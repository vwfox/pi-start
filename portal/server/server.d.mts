import type { Server } from 'node:http';
export function start(port?: number): Promise<Server>;
export function subjectOf(authorization: string | undefined): string | undefined;
export function prefsFile(dir: string, subject: string): string;
export function validPrefs(value: unknown): boolean;
