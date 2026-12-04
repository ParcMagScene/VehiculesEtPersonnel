import { fmtDate, triggerOnEnterSpace } from './affaireDetailUtils';

export default function TaskStepsSummary({ visibleSteps, taskSteps, statusMap, onOpen }) {
  return (
    <div
      className="task-steps-summary"
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => triggerOnEnterSpace(event, onOpen)}
    >
      {visibleSteps
        .filter((step) => taskSteps[step.key]?.enabled)
        .map((step) => {
          const task = taskSteps[step.key];
          const statusInfo = statusMap[task.status] || statusMap.pending;
          return (
            <span
              key={step.key}
              className="task-step-chip"
              style={{
                '--tsc-color': step.color,
                '--tsc-bg': `${step.color}10`,
              }}
              title={task.notes || `${step.label} — ${statusInfo.label}`}
            >
              <span className="tsc-emoji">{step.emoji}</span>
              <span className="tsc-label">{step.label}</span>
              {task.date && (
                <span className="tsc-date">
                  {fmtDate(task.date)}
                  {task.period
                    ? ` · ${task.period === 'AM' ? 'Matin' : task.period === 'PM' ? 'A-M' : 'Jour'}`
                    : ''}
                </span>
              )}
              <span
                className="tsc-status"
                style={{
                  '--tsc-status-bg': statusInfo.bg,
                  '--tsc-status-color': statusInfo.color,
                }}
              >
                {statusInfo.label}
              </span>
            </span>
          );
        })}
    </div>
  );
}
