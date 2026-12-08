/** Legacy six-character Supabase sharing is disabled during Firebase migration. */
import type { SharePayload } from "./sharePayload";
export const CODE_PATTERN = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
export const SHARE_EXPIRY_DAYS = 7;
export function normalizeCode(raw: string): string { return raw.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 6); }
export async function loadShareConfig(): Promise<boolean> { return false; }
export async function createShareSession(_payload: SharePayload): Promise<string> { throw new Error("NOT_CONFIGURED"); }
export async function getShareSession(_code: string): Promise<unknown> { throw new Error("NOT_CONFIGURED"); }
export function isNotConfiguredError(error: unknown): boolean { return error instanceof Error && error.message === "NOT_CONFIGURED"; }
export function isNotFoundError(_error: unknown): boolean { return false; }
export function recallIssuedCode(): { code: string; groupLabel: string; at: number } | null { return null; }
export function rememberIssuedCode(_code: string, _groupLabel: string): void { /* disabled */ }
