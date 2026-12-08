import { Controller, Get, Inject, Logger, Post, Req, Res, UseGuards, type DynamicModule, type ModuleMetadata, type Provider, type Type } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Gate, type Actor } from '@iikno/humangate';
import { handleMcpRequest } from '@iikno/humangate/mcp';
import { AgentKeyGuard } from './agent-key.guard.js';
import { AgentToolExplorer } from './explorer.js';
import { HUMANGATE_GATE, HUMANGATE_OPTIONS, type HumanGateOptions } from './tokens.js';

/** The MCP endpoint (POST for JSON-RPC, GET for SSE), protected by AgentKeyGuard. */
function mcpController(path: string, decorators: ClassDecorator[]): Type {
  @Controller(path)
  @UseGuards(AgentKeyGuard)
  class McpController {
    private readonly log = new Logger('HumanGate');
    constructor(@Inject(HUMANGATE_GATE) private readonly gate: Gate, @Inject(HUMANGATE_OPTIONS) private readonly o: HumanGateOptions) {}

    private handle(req: { agent: Actor; body: unknown; raw?: unknown }, res: { raw?: unknown }) {
      // Express passes node's req/res directly; Fastify wraps them in .raw.
      const nodeReq = (req.raw ?? req) as Parameters<typeof handleMcpRequest>[2];
      const nodeRes = (res.raw ?? res) as Parameters<typeof handleMcpRequest>[3];
      return handleMcpRequest(this.gate, req.agent, nodeReq, nodeRes, req.body, this.o.server, (tool, err) => this.log.error(`${tool}: ${(err as Error)?.message}`));
    }

    @Post() post(@Req() req: any, @Res() res: any) { return this.handle(req, res); }
    @Get() get(@Req() req: any, @Res() res: any) { return this.handle(req, res); }
  }
  for (const d of decorators) d(McpController);
  return McpController;
}

const gateProvider: Provider = {
  provide: HUMANGATE_GATE,
  inject: [HUMANGATE_OPTIONS],
  useFactory: (o: HumanGateOptions) =>
    new Gate({ tools: o.tools ?? [], can: o.can, approvals: o.approvals, audit: o.audit, wrap: o.wrap, approvalPermission: o.approvalPermission, proposalTtlMs: o.proposalTtlMs }),
};

export interface HumanGateAsyncOptions extends Pick<ModuleMetadata, 'imports'> {
  /** The route must be known before the factory runs. Default 'mcp'; `false` = no controller. */
  path?: string | false;
  /** Applied to the generated controller; like `path`, it must be known before the factory runs. */
  controllerDecorators?: ClassDecorator[];
  inject?: any[];
  useFactory: (...args: any[]) => Omit<HumanGateOptions, 'path' | 'controllerDecorators'> | Promise<Omit<HumanGateOptions, 'path' | 'controllerDecorators'>>;
}

export class HumanGateModule {
  static forRoot(options: HumanGateOptions): DynamicModule {
    return this.build({ provide: HUMANGATE_OPTIONS, useValue: options }, options.path, [], options.controllerDecorators);
  }

  /** Use it when your stores need other providers (Prisma, Redis...). */
  static forRootAsync(o: HumanGateAsyncOptions): DynamicModule {
    return this.build({ provide: HUMANGATE_OPTIONS, inject: o.inject ?? [], useFactory: async (...a: any[]) => ({ ...(await o.useFactory(...a)), path: o.path }) }, o.path, o.imports ?? [], o.controllerDecorators);
  }

  private static build(options: Provider, path: string | false | undefined, imports: NonNullable<ModuleMetadata['imports']>, decorators: ClassDecorator[] = []): DynamicModule {
    return {
      module: HumanGateModule,
      global: true,
      imports: [DiscoveryModule, ...imports],
      controllers: path === false ? [] : [mcpController(path ?? 'mcp', decorators)],
      providers: [options, gateProvider, AgentKeyGuard, AgentToolExplorer],
      exports: [HUMANGATE_GATE, HUMANGATE_OPTIONS, AgentKeyGuard],
    };
  }
}
