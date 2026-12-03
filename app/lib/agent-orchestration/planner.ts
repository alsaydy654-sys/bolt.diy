import {
  OrchestrationPlanError,
  type AgentTask,
  type ExecutionPlan,
  type OrchestrationPolicy,
  type TaskState,
} from './types';

const AGENT_ID_PATTERN = /^AG-(00[1-9]|01[0-9]|02[0-5])$/;

export function createExecutionPlan(
  tasks: AgentTask[],
  policy: OrchestrationPolicy,
): ExecutionPlan {
  if (tasks.length === 0) {
    throw new OrchestrationPlanError('EMPTY_PLAN', 'At least one task is required.');
  }
  if (tasks.length > policy.maxTasks) {
    throw new OrchestrationPlanError('TASK_LIMIT_EXCEEDED', 'Task limit exceeded.');
  }

  const byId = new Map<string, AgentTask>();
  for (const task of tasks) {
    if (byId.has(task.id)) {
      throw new OrchestrationPlanError('DUPLICATE_TASK_ID', `Duplicate task ID: ${task.id}`);
    }
    if (!AGENT_ID_PATTERN.test(task.assignedAgentId)) {
      throw new OrchestrationPlanError('INVALID_AGENT_ID', `Unknown agent ID: ${task.assignedAgentId}`);
    }
    if (!Number.isFinite(task.estimatedCostUsd) || task.estimatedCostUsd < 0) {
      throw new OrchestrationPlanError('INVALID_TASK_BUDGET', `Invalid estimate for ${task.id}`);
    }
    if (
      !Number.isInteger(task.maxAttempts) ||
      task.maxAttempts < 1 ||
      task.maxAttempts > policy.maxAttemptsPerTask
    ) {
      throw new OrchestrationPlanError('INVALID_ATTEMPT_LIMIT', `Invalid attempt limit for ${task.id}`);
    }
    byId.set(task.id, task);
  }

  let totalEstimatedCostUsd = 0;
  for (const task of tasks) {
    totalEstimatedCostUsd += task.estimatedCostUsd;
    for (const dependencyId of task.dependsOn) {
      if (dependencyId === task.id) {
        throw new OrchestrationPlanError('SELF_DEPENDENCY', `${task.id} cannot depend on itself.`);
      }
      if (!byId.has(dependencyId)) {
        throw new OrchestrationPlanError('UNKNOWN_DEPENDENCY', `Unknown dependency: ${dependencyId}`);
      }
    }
  }

  if (totalEstimatedCostUsd > policy.maxEstimatedCostUsd) {
    throw new OrchestrationPlanError('COST_LIMIT_EXCEEDED', 'Estimated cost limit exceeded.');
  }

  // Kahn-style topological layering. Each wave can run in parallel.
  const remaining = new Set(tasks.map((task) => task.id));
  const completed = new Set<string>();
  const waves: string[][] = [];

  while (remaining.size > 0) {
    const wave = tasks
      .filter(
        (task) =>
          remaining.has(task.id) &&
          task.dependsOn.every((dependencyId) => completed.has(dependencyId)),
      )
      .map((task) => task.id);

    if (wave.length === 0) {
      throw new OrchestrationPlanError('DEPENDENCY_CYCLE', 'Task dependencies contain a cycle.');
    }

    waves.push(wave);
    for (const taskId of wave) {
      remaining.delete(taskId);
      completed.add(taskId);
    }
  }

  return {
    waves,
    totalEstimatedCostUsd,
    taskCount: tasks.length,
  };
}

/**
 * Dispatch is denied unless every dependency succeeded, the task is queued,
 * the retry budget remains, and the estimated task cost fits the remaining cap.
 */
export function canDispatchTask(
  task: AgentTask,
  states: Record<string, TaskState>,
  policy: OrchestrationPolicy,
  spentCostUsd: number,
): boolean {
  const ownState = states[task.id];
  if (!ownState || ownState.status !== 'queued') return false;
  if (ownState.attempts >= task.maxAttempts) return false;
  if (task.dependsOn.some((id) => states[id]?.status !== 'succeeded')) return false;
  if (!Number.isFinite(spentCostUsd) || spentCostUsd < 0) return false;
  return spentCostUsd + task.estimatedCostUsd <= policy.maxEstimatedCostUsd;
}

/** A task requiring human approval cannot enter running state without approval. */
export function canStartTask(task: AgentTask, humanApproved: boolean): boolean {
  return !task.requiresHumanApproval || humanApproved;
}
