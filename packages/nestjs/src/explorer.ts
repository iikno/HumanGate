import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { Gate, ToolDefinition } from '@iikno/humangate';
import type { AgentToolOptions } from './decorators.js';
import { AGENT_TOOL, HUMANGATE_GATE, REQUIRES_APPROVAL } from './tokens.js';

/** Finds every @AgentTool method in your providers and registers it in the Gate. */
@Injectable()
export class AgentToolExplorer implements OnModuleInit {
  private readonly log = new Logger('HumanGate');
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
    @Inject(HUMANGATE_GATE) private readonly gate: Gate,
  ) {}

  onModuleInit() {
    let n = 0;
    for (const wrapper of this.discovery.getProviders()) {
      const instance = wrapper.instance as Record<string, unknown> | undefined;
      if (!instance || typeof instance !== 'object' || !wrapper.isDependencyTreeStatic()) continue;
      const proto = Object.getPrototypeOf(instance);
      for (const method of this.scanner.getAllMethodNames(proto)) {
        const fn = proto[method];
        const meta = this.reflector.get<AgentToolOptions | undefined>(AGENT_TOOL, fn);
        if (!meta) continue;
        const approval = this.reflector.get<ToolDefinition<any>['requiresApproval'] | undefined>(REQUIRES_APPROVAL, fn);
        this.gate.add({
          ...meta,
          // Bind a function rule to the provider so `this` reaches its injected services (no-op for arrows).
          ...(approval !== undefined && { requiresApproval: typeof approval === 'function' ? approval.bind(instance) : approval }),
          run: (args, ctx) => (instance[method] as (...a: unknown[]) => unknown).call(instance, args, ctx),
        });
        n++;
      }
    }
    this.log.log(`${n} agent tool(s) registered`);
  }
}
