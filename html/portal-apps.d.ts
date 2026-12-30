// Types of portal-apps.js for the launcher module (portal/src); the page itself does not need them.
export declare const SESSION: string;
export declare const PORTAL_ICONS: Record<string, string>;
export declare function colorOf(id: string): [string, string];
export interface PortalApp {
  id: string;
  name: string;
  icon: string;
  color: [string, string];
  portal: true;
  /** Opens in a new tab */
  tab: boolean;
  /** The portal's path to open in the portal */
  view?: string;
  href: string;
}
export declare function toPortalApps(answer: unknown): PortalApp[];
export declare function portalApps(token?: string | null): Promise<PortalApp[]>;
export declare const SERVICE: string;
export declare const RECHECK_MS: number;
export declare function fromMenu(xml: string): { shortcuts: unknown[]; modules: unknown[]; version: string } | null;
export interface PortalUser { user: string; name: string; email?: string | null }
export declare function portalState(token?: string | null): Promise<{ apps: PortalApp[]; version: string; user?: PortalUser }>;
export declare function portalUser(): Promise<PortalUser | null>;
export declare function versionOf(answer: unknown): string;
