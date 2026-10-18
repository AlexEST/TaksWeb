/// <reference types="astro/client" />

interface ImportMetaEnv {
  /** GoatCounter site code; empty disables analytics (spec §9). */
  readonly PUBLIC_GOATCOUNTER_CODE?: string;
}
