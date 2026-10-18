#!/usr/bin/env python3
"""
Эталонный расчёт для golden-теста движка (ТЗ §12).

Это НЕЗАВИСИМАЯ реализация формул из ТЗ §6: она написана по тексту спецификации, а не
списана с Kotlin-кода. Смысл именно в этом — если обе реализации сойдутся до цента,
вероятность одинаковой ошибки в обеих мала.

Что делает:
  1. качает реальный срез цен Elering за окно, где происходят сразу два интересных события —
     переход рынка с 60 на 15 минут (30.09.2025) и перевод часов осенью (26.10.2025);
  2. синтезирует двухмесячный профиль потребления (детерминированно, seed=42), причём
     первый месяц — 15-минутный, второй — часовой, чтобы golden-набор сам по себе покрывал
     ресемплирование в обе стороны;
  3. считает ожидаемую стоимость по каждому пакету и пишет expected.json.

Запуск:  python tools/golden/build_golden.py            — качает цены заново
         python tools/golden/build_golden.py --offline  — берёт уже лежащие prices.csv и
                                                          consumption.csv, пересчитывает только
                                                          expected.json (так добавляются пакеты,
                                                          не трогая входные данные)
Выход:   engine/src/test/resources/golden/{prices.csv,consumption.csv,expected.json}

Этот же набор — контракт между платформами: веб-движок (репозиторий taks-web) копирует эти три
файла и обязан совпасть с expected.json до цента, как и Kotlin.
"""

from __future__ import annotations

import json
import random
import sys
import urllib.request
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP, getcontext
from pathlib import Path
from zoneinfo import ZoneInfo

getcontext().prec = 40

TALLINN = ZoneInfo("Europe/Tallinn")
UTC = timezone.utc
OUT = Path(__file__).resolve().parents[2] / "engine" / "src" / "test" / "resources" / "golden"

# Окно golden-набора: захватывает и переход MTU 60→15 мин, и осенний перевод часов.
PERIOD_START = date(2025, 9, 15)
PERIOD_END_EXCLUSIVE = date(2025, 11, 15)

# Граница смены разрешения синтетического потребления: до неё 15 мин, после — час.
CONSUMPTION_SWITCH = date(2025, 10, 15)

WORKING_SCALE = Decimal("1e-12")


def q(value: Decimal) -> Decimal:
    """Округление до рабочей точности движка — 12 знаков, half-up."""
    return value.quantize(WORKING_SCALE, rounding=ROUND_HALF_UP)


# --------------------------------------------------------------------------------------
# 1. Цены
# --------------------------------------------------------------------------------------

def fetch_prices() -> list[tuple[int, int, Decimal]]:
    """(unix_start, duration_minutes, cents_per_kwh). Длительность выводится из шага меток."""
    start = datetime.combine(PERIOD_START, datetime.min.time(), TALLINN).astimezone(UTC)
    end = datetime.combine(PERIOD_END_EXCLUSIVE, datetime.min.time(), TALLINN).astimezone(UTC)

    raw: list[tuple[int, Decimal]] = []
    cursor = start
    while cursor < end:
        chunk_end = min(cursor + timedelta(days=14), end)
        url = (
            "https://dashboard.elering.ee/api/nps/price"
            f"?start={cursor.strftime('%Y-%m-%dT%H:%M:%S.000Z')}"
            f"&end={chunk_end.strftime('%Y-%m-%dT%H:%M:%S.000Z')}"
        )
        print(f"  GET {url}")
        with urllib.request.urlopen(url, timeout=60) as resp:
            payload = json.load(resp)
        if not payload.get("success"):
            raise RuntimeError("Elering returned success=false")
        for row in payload["data"]["ee"]:
            # €/МВт·ч без НДС → центы/кВт·ч (ТЗ §4.1): делим на 10.
            raw.append((int(row["timestamp"]), Decimal(str(row["price"])) / Decimal(10)))
        cursor = chunk_end

    raw = sorted(set(raw), key=lambda r: r[0])
    # Дубли по метке времени (стыки чанков) уже сняты set(); проверим, что цены не разошлись.
    seen: dict[int, Decimal] = {}
    for ts, price in raw:
        if ts in seen and seen[ts] != price:
            raise RuntimeError(f"conflicting prices for {ts}")
        seen[ts] = price
    stamps = sorted(seen)

    out: list[tuple[int, int, Decimal]] = []
    for i, ts in enumerate(stamps):
        if i + 1 < len(stamps):
            minutes = (stamps[i + 1] - ts) // 60
        else:
            minutes = out[-1][1] if out else 60
        out.append((ts, minutes, seen[ts]))
    return out


# --------------------------------------------------------------------------------------
# 2. Потребление
# --------------------------------------------------------------------------------------

def synth_consumption() -> list[tuple[int, int, Decimal]]:
    """Правдоподобный профиль эстонского домохозяйства: две пики, выходные выше, осень холоднее."""
    rng = random.Random(42)
    rows: list[tuple[int, int, Decimal]] = []

    cursor = datetime.combine(PERIOD_START, datetime.min.time(), TALLINN).astimezone(UTC)
    end = datetime.combine(PERIOD_END_EXCLUSIVE, datetime.min.time(), TALLINN).astimezone(UTC)

    while cursor < end:
        local = cursor.astimezone(TALLINN)
        minutes = 15 if local.date() < CONSUMPTION_SWITCH else 60

        base = 0.18
        if 6 <= local.hour < 9:
            base += 0.35
        if 17 <= local.hour < 22:
            base += 0.55
        if local.weekday() >= 5:
            base += 0.12
        # Сезонность: середина ноября заметно холоднее середины сентября.
        base *= 1.0 + 0.25 * ((local.month - 9) * 30 + local.day) / 60.0

        kwh = base * (minutes / 60.0) * rng.uniform(0.85, 1.15)
        rows.append((int(cursor.timestamp()), minutes, Decimal(str(round(kwh, 4)))))
        cursor += timedelta(minutes=minutes)

    return rows


# --------------------------------------------------------------------------------------
# 3. НДС, праздники, окно день/ночь
# --------------------------------------------------------------------------------------

VAT_TABLE = [
    (date(1, 1, 1), Decimal("0.20")),
    (date(2024, 1, 1), Decimal("0.22")),
    (date(2025, 7, 1), Decimal("0.24")),
]


def vat_multiplier(day: date) -> Decimal:
    rate = next(r for frm, r in reversed(VAT_TABLE) if day >= frm)
    return Decimal(1) + rate


def easter(year: int) -> date:
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    f, g = (b + 8) // 25, (b - (b + 8) // 25 + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month = (h + l - 7 * m + 114) // 31
    day = ((h + l - 7 * m + 114) % 31) + 1
    return date(year, month, day)


def holidays(year: int) -> set[date]:
    e = easter(year)
    return {
        date(year, 1, 1), date(year, 2, 24), e - timedelta(days=2), e,
        date(year, 5, 1), e + timedelta(days=49), date(year, 6, 23), date(year, 6, 24),
        date(year, 8, 20), date(year, 12, 24), date(year, 12, 25), date(year, 12, 26),
    }


def is_day_tariff(local: datetime) -> bool:
    """Elektrilevi: Пн–Пт 07:00–22:00, кроме госпраздников. Проверено 31.07.2026."""
    if local.date() in holidays(local.year):
        return False
    if local.weekday() >= 5:
        return False
    return 7 <= local.hour < 22


# --------------------------------------------------------------------------------------
# 4. Расчёт
# --------------------------------------------------------------------------------------

PACKAGES = [
    {"id": "spot-margin", "kind": "spot", "name": "Spot +0.80", "fee": 199, "margin": "0.80"},
    {"id": "spot-bare", "kind": "spot", "name": "Spot bare", "fee": 0, "margin": "0.00"},
    {"id": "fixed", "kind": "fixed", "name": "Fixed 12.50", "fee": 149, "rate": "12.50"},
    {"id": "daynight", "kind": "daynight", "name": "Day/Night", "fee": 179,
     "day": "13.20", "night": "8.90"},
    # Схема каталога v2. Доля 0.5 — как у живого «Paindlik Klõps» Elektrum.
    {"id": "mixed", "kind": "mixed", "name": "Mixed 50%", "fee": 154,
     "rate": "13.367", "margin": "0.446", "share": "0.5"},
    # Биржа апрель–сентябрь, фикс октябрь–март (как «Hooajakindel» Enefit). Граница сезона
    # 01.10.2025 00:00 по Таллину = 30.09 21:00 UTC лежит внутри окна: час 21–22 UTC уже
    # октябрь по местному календарю и обязан считаться по фиксу, а не по бирже.
    {"id": "seasonal", "kind": "seasonal", "name": "Seasonal Apr-Sep", "fee": 165,
     "rate": "12.000", "margin": "0.900", "spot_months": [4, 5, 6, 7, 8, 9]},
]


def unit_price(pkg: dict, local: datetime, spot: Decimal) -> Decimal:
    if pkg["kind"] == "spot":
        return spot + Decimal(pkg["margin"])
    if pkg["kind"] == "fixed":
        return Decimal(pkg["rate"])
    if pkg["kind"] == "mixed":
        # доля × ставка + (1 − доля) × (спот + маржа), доля зажата в 0..1 — README taks-catalog.
        share = min(max(Decimal(pkg["share"]), Decimal(0)), Decimal(1))
        return share * Decimal(pkg["rate"]) + (Decimal(1) - share) * (spot + Decimal(pkg["margin"]))
    if pkg["kind"] == "seasonal":
        # Месяц — по МЕСТНОМУ времени начала интервала.
        if local.month in pkg["spot_months"]:
            return spot + Decimal(pkg["margin"])
        return Decimal(pkg["rate"])
    return Decimal(pkg["day"]) if is_day_tariff(local) else Decimal(pkg["night"])


def month_key(local: datetime) -> str:
    return f"{local.year:04d}-{local.month:02d}"


def month_spans() -> list[dict]:
    """Календарные месяцы периода: доля абонплаты (в ДНЯХ) и минуты периода."""
    spans = []
    cursor = date(PERIOD_START.year, PERIOD_START.month, 1)
    while cursor < PERIOD_END_EXCLUSIVE:
        nxt = date(cursor.year + (cursor.month == 12), (cursor.month % 12) + 1, 1)
        frm = max(cursor, PERIOD_START)
        to = min(nxt, PERIOD_END_EXCLUSIVE)
        length = (nxt - cursor).days
        # ВАЖНО: приводим к UTC перед вычитанием. Если у двух aware-datetime один и тот же
        # объект tzinfo, CPython возвращает НАИВНУЮ разницу и молча теряет час перевода часов —
        # октябрь тогда выходит 44640 минут вместо 44700, и покрытие превышает 100%.
        minutes = int(
            (datetime.combine(to, datetime.min.time(), TALLINN).astimezone(UTC)
             - datetime.combine(frm, datetime.min.time(), TALLINN).astimezone(UTC)).total_seconds() // 60
        )
        spans.append({
            "key": f"{cursor.year:04d}-{cursor.month:02d}",
            "fee_months": q(Decimal((to - frm).days) / Decimal(length)),
            "period_minutes": minutes,
            "vat": vat_multiplier(frm),
        })
        cursor = nxt
    return spans


def build_slices(consumption, prices):
    """Пересечение интервалов — ровно правило ресемплирования из ТЗ §6.1."""
    slices = []
    covered_minutes = {}
    covered_kwh = {}
    uncovered_kwh = {}

    p_index = 0
    for c_start, c_minutes, c_kwh in consumption:
        c_end = c_start + c_minutes * 60
        while p_index < len(prices) and prices[p_index][0] + prices[p_index][1] * 60 <= c_start:
            p_index += 1

        covered_here = 0
        j = p_index
        while j < len(prices) and prices[j][0] < c_end:
            p_start, p_minutes, p_price = prices[j]
            p_end = p_start + p_minutes * 60
            start = max(c_start, p_start)
            end = min(c_end, p_end)
            if start < end:
                minutes = (end - start) // 60
                kwh = c_kwh if minutes == c_minutes else q(c_kwh * Decimal(minutes) / Decimal(c_minutes))
                local = datetime.fromtimestamp(start, UTC).astimezone(TALLINN)
                key = month_key(local)
                slices.append((local, kwh, p_price, key))
                covered_here += minutes
                covered_minutes[key] = covered_minutes.get(key, 0) + minutes
                covered_kwh[key] = covered_kwh.get(key, Decimal(0)) + kwh
            j += 1

        missing = c_minutes - covered_here
        if missing > 0:
            local = datetime.fromtimestamp(c_start, UTC).astimezone(TALLINN)
            key = month_key(local)
            share = q(c_kwh * Decimal(missing) / Decimal(c_minutes))
            uncovered_kwh[key] = uncovered_kwh.get(key, Decimal(0)) + share

    return slices, covered_minutes, covered_kwh, uncovered_kwh


def read_rows(path: Path) -> list[tuple[int, int, Decimal]]:
    rows = []
    with path.open(encoding="utf-8") as fh:
        next(fh)
        for line in fh:
            if line.strip():
                ts, minutes, value = line.strip().split(",")
                rows.append((int(ts), int(minutes), Decimal(value)))
    return rows


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    offline = "--offline" in sys.argv

    if offline:
        prices = read_rows(OUT / "prices.csv")
        consumption = read_rows(OUT / "consumption.csv")
        print(f"Offline: {len(prices)} price and {len(consumption)} consumption intervals from {OUT}")
    else:
        print("Fetching real Elering prices...")
        prices = fetch_prices()
        print(f"  {len(prices)} price intervals")

        consumption = synth_consumption()
        print(f"  {len(consumption)} consumption intervals")

    slices, covered_minutes, covered_kwh, uncovered_kwh = build_slices(consumption, prices)
    spans = month_spans()

    total_covered = sum(covered_minutes.values())
    total_period = sum(s["period_minutes"] for s in spans)

    results = []
    for pkg in PACKAGES:
        per_month_energy_ex: dict[str, Decimal] = {}
        per_month_energy_incl: dict[str, Decimal] = {}
        for local, kwh, spot, key in slices:
            cost = kwh * unit_price(pkg, local, spot)
            per_month_energy_ex[key] = per_month_energy_ex.get(key, Decimal(0)) + cost
            per_month_energy_incl[key] = (
                per_month_energy_incl.get(key, Decimal(0)) + cost * vat_multiplier(local.date())
            )

        months = []
        for span in spans:
            key = span["key"]
            fee_ex = Decimal(pkg["fee"]) * span["fee_months"]
            months.append({
                "month": key,
                "energy_ex_vat_cents": str(per_month_energy_ex.get(key, Decimal(0))),
                "energy_incl_vat_cents": str(per_month_energy_incl.get(key, Decimal(0))),
                "fee_ex_vat_cents": str(fee_ex),
                "fee_incl_vat_cents": str(fee_ex * span["vat"]),
                "kwh": str(covered_kwh.get(key, Decimal(0))),
            })

        total_ex = sum(
            (Decimal(m["energy_ex_vat_cents"]) + Decimal(m["fee_ex_vat_cents"]) for m in months),
            Decimal(0),
        )
        total_incl = sum(
            (Decimal(m["energy_incl_vat_cents"]) + Decimal(m["fee_incl_vat_cents"]) for m in months),
            Decimal(0),
        )
        results.append({
            "id": pkg["id"],
            "name": pkg["name"],
            "months": months,
            "total_ex_vat_cents": str(total_ex.quantize(Decimal("1"), rounding=ROUND_HALF_UP)),
            "total_incl_vat_cents": str(total_incl.quantize(Decimal("1"), rounding=ROUND_HALF_UP)),
            "total_ex_vat_euros": str((total_ex / 100).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
            "total_incl_vat_euros": str((total_incl / 100).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
        })

    with (OUT / "prices.csv").open("w", encoding="utf-8", newline="\n") as fh:
        fh.write("start_unix,duration_minutes,cents_per_kwh\n")
        for ts, minutes, price in prices:
            fh.write(f"{ts},{minutes},{price}\n")

    with (OUT / "consumption.csv").open("w", encoding="utf-8", newline="\n") as fh:
        fh.write("start_unix,duration_minutes,kwh\n")
        for ts, minutes, kwh in consumption:
            fh.write(f"{ts},{minutes},{kwh}\n")

    expected = {
        "_comment": "Сгенерировано tools/golden/build_golden.py — независимая реализация ТЗ §6.",
        "period_start": PERIOD_START.isoformat(),
        "period_end_exclusive": PERIOD_END_EXCLUSIVE.isoformat(),
        "coverage_percent": str(
            (Decimal(total_covered) * 100 / Decimal(total_period)).quantize(
                Decimal("0.0001"), rounding=ROUND_HALF_UP)
        ),
        "total_covered_kwh": str(sum(covered_kwh.values(), Decimal(0))),
        "total_uncovered_kwh": str(sum(uncovered_kwh.values(), Decimal(0))),
        "packages": results,
    }
    with (OUT / "expected.json").open("w", encoding="utf-8", newline="\n") as fh:
        json.dump(expected, fh, indent=2, ensure_ascii=False)
        fh.write("\n")

    print(f"\nWrote golden fixtures to {OUT}")
    print(f"  coverage: {expected['coverage_percent']}%")
    for r in results:
        print(f"  {r['name']:<14} {r['total_incl_vat_euros']:>10} EUR incl VAT")


if __name__ == "__main__":
    main()
