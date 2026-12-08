import { HttpException, Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { HumanGateError, MemoryRateLimiter, agentActor, authenticate, type RateLimiter } from '@iikno/humangate';
import { HUMANGATE_OPTIONS, type HumanGateOptions } from './tokens.js';

/**
 * `Authorization: Bearer <prefix>...` → loads the key, checks it is active, applies the rate limit,
 * and leaves `req.agentKey` and `req.agent` (an Actor with the key's role and tenant).
 * If your app has a global auth guard for people, mark the MCP route as public for it: this guard replaces it there.
 */
@Injectable()
export class AgentKeyGuard implements CanActivate {
  private readonly limiter: RateLimiter;
  constructor(@Inject(HUMANGATE_OPTIONS) private readonly o: HumanGateOptions) {
    this.limiter = o.rateLimiter ?? new MemoryRateLimiter();
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const http = ctx.switchToHttp();
    const req = http.getRequest();
    try {
      const key = await authenticate(this.o.keyStore, req.headers?.authorization, { prefix: this.o.prefix });
      const r = await this.limiter.consume(key.id);
      if (!r.ok) {
        http.getResponse().setHeader?.('Retry-After', String(r.retryAfter));
        throw new HumanGateError('Too many requests', 429, 'rate_limited');
      }
      req.agentKey = key;
      req.agent = agentActor(key);
      return true;
    } catch (e) {
      if (e instanceof HumanGateError) throw new HttpException(e.message, e.status);
      throw e;
    }
  }
}
