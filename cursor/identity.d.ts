export type Identity =
  | {
      verified: true;
      sub: string;
      kind: "person" | "key";
      name: string;
      email: string;
      emailVerified: boolean;
      stage: "production" | "preview";
      simulated: boolean;
      appVisibility: "private" | "team" | "public";
    }
  | { verified: false; reason: string };

export function requireIdentity(request: Request): Promise<Identity | Response>;
export function getIdentity(request: Request): Promise<Identity>;
