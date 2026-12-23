export const LIMITS: Record<string, number>;
export class ContentError extends Error { code: 'bad' | 'conflict'; }
export function checkContent(value: unknown): { ok: true; content: any } | { ok: false; error: string };
export function applyOps(content: any, ops: unknown): any;
export function serialize(content: any): string;
export function touchedIds(a: any, b: any): string[];
export function normalizeContent(content: unknown): any;
