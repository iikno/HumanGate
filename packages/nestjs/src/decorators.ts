import { Inject, SetMetadata, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { ToolDefinition } from '@iikno/humangate';
import { AGENT_TOOL, HUMANGATE_GATE, REQUIRES_APPROVAL } from './tokens.js';

export type AgentToolOptions = Pick<ToolDefinition<any>, 'name' | 'description' | 'permission' | 'input' | 'requiresApproval'>;

/**
 * Turns a provider method into an MCP tool. The method receives `(args, ctx)`.
 *
 * @example
 * ＠AgentTool({ name: 'post_publish', description: 'Publish a post', permission: 'posts.publish', input: z.object({ id: z.uuid() }) })
 * ＠RequiresApproval()
 * publish({ id }, { actor }) { ... }
 */
export const AgentTool = (o: AgentToolOptions): MethodDecorator => SetMetadata(AGENT_TOOL, o);

/**
 * A person must approve every call before the method runs.
 * Pass a function to decide per call, e.g. `RequiresApproval((_, { actor }) => !actor.metadata?.replyDirect)`.
 * With a regular `function`, `this` is the provider instance, so you can use its injected services:
 * `RequiresApproval(function (this: PostsService, args) { return this.policy.needsReview(args) })`.
 */
export const RequiresApproval = (when: ToolDefinition<any>['requiresApproval'] = true): MethodDecorator => SetMetadata(REQUIRES_APPROVAL, when);

/** Injects the Gate, to approve or reject proposals from your own (human-authenticated) controllers. */
export const InjectGate = () => Inject(HUMANGATE_GATE);

/** The Actor of the agent behind the current request (set by AgentKeyGuard). */
export const CurrentAgent = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().agent);
