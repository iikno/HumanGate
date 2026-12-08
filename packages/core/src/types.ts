/** Who is acting. Agents act through an API key; humans approve or reject what agents propose. */
export type ActorType = 'agent' | 'human' | 'system';

export interface Actor {
  type: ActorType;
  /** Agent: the API key id. Human: the user id. */
  id: string;
  /** Role used for permission checks (same roles your app already uses for people). */
  role: string;
  /** Optional tenant/workspace the actor is scoped to. */
  tenantId?: string;
  /** Agent keys are created by a person; tools that need an author can use this id. */
  onBehalfOf?: string;
  /** Per-key options copied from the key, e.g. `{ replyDirect: true }`. */
  metadata?: Record<string, unknown>;
}

/** Builds the agent actor for an authenticated key. */
export const agentActor = (key: { id: string; role: string; tenantId?: string; createdBy: string; metadata?: Record<string, unknown> }): Actor => ({
  type: 'agent', id: key.id, role: key.role, onBehalfOf: key.createdBy,
  ...(key.tenantId !== undefined && { tenantId: key.tenantId }),
  ...(key.metadata && { metadata: key.metadata }),
});

/** Answers "can this role do this permission?". Plug in your app's existing RBAC. */
export type CanFn = (role: string, permission: string) => boolean;

export class HumanGateError extends Error {
  constructor(
    message: string,
    /** HTTP-like status: 400 invalid input, 403 forbidden, 404 not found, 409 conflict, 429 rate limited. */
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'HumanGateError';
  }
}
