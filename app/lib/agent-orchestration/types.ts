/**
 * OUR AI BUILDER — isolated orchestration MVP.
 * This module defines contracts only; it does not invoke models, tools, or workers.
 */

export type AgentId = `AG-${string}`;

export type TaskStatus =
  | 'queued'
  | 'ready'
  | 'awaiting_approval'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface AgentTask {
  id: string;
  title: string;
  assignedAgentId: AgentId;
  dependsOn: string[];
  estimatedCostUsd: number;
  maxAttempts: number;
  requiresHumanApproval: boolean;
}

export interface OrchestrationPolicy {
  maxTasks: number;
  maxEstimatedCostUsd: number;
  maxAttemptsPerTask: number;
}

export interface ExecutionPlan {
  waves: string[][];
  totalEstimatedCostUsd: number;
  taskCount: number;
}

export interface TaskState {
  status: TaskStatus;
  attempts: number;
  actualCostUsd: number;
}

export type PlanErrorCode =
  | 'EMPTY_PLAN'
  | 'TASK_LIMIT_EXCEEDED'
  | 'DUPLICATE_TASK_ID'
  | 'INVALID_AGENT_ID'
  | 'INVALID_TASK_BUDGET'
  | 'INVALID_ATTEMPT_LIMIT'
  | 'UNKNOWN_DEPENDENCY'
  | 'SELF_DEPENDENCY'
  | 'DEPENDENCY_CYCLE'
  | 'COST_LIMIT_EXCEEDED';

export class OrchestrationPlanError extends Error {
  constructor(
    public readonly code: PlanErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'OrchestrationPlanError';
  }
}
