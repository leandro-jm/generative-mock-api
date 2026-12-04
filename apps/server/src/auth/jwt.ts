import { SignJWT, jwtVerify } from "jose";
import { createHash } from "node:crypto";

const ISSUER = "mock-api";

export interface Claims {
  sub: string;
  scopes: string[];
  name?: string;
  /** Chave que originou o token: revogar a chave invalida o token. */
  kid?: string;
  /** Workspace ao qual o token dá acesso. */
  ws?: string;
  /** Emitido em (segundos), preenchido na verificação. */
  iat?: number;
}

export class JwtService {
  private key: Uint8Array;
  constructor(secret: string) {
    this.key = createHash("sha256").update(`jwt:${secret}`).digest();
  }

  async sign(claims: Claims, ttlMinutes: number): Promise<string> {
    return new SignJWT({ scopes: claims.scopes, name: claims.name, kid: claims.kid, ws: claims.ws })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(claims.sub)
      .setIssuer(ISSUER)
      .setIssuedAt()
      .setExpirationTime(`${ttlMinutes}m`)
      .sign(this.key);
  }

  async verify(token: string): Promise<Claims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, { issuer: ISSUER, algorithms: ["HS256"] });
      return { sub: String(payload.sub), scopes: (payload.scopes as string[]) ?? [], name: payload.name as string | undefined, kid: payload.kid as string | undefined, ws: payload.ws as string | undefined, iat: payload.iat };
    } catch {
      return null;
    }
  }
}
