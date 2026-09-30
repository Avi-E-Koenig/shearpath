# Coordination

Getting the right person to act next: turning business events into tasks and notifications, and letting operators ask for help.

## Language

**Role**:
A named set of permissions that the system checks; one person may hold several, and a role is not a person or a job title.
_Avoid_: Functional role, user type, job title

**Supervisor**:
The role that watches the whole floor and owns escalations.
_Avoid_: Monitor-operations role, manager

**Event**:
A recorded business fact, such as stock dispatched or an order revision imported; never changed afterwards.
_Avoid_: Log entry, message, domain event, error

**Alert**:
A message that informs a role, with nothing to claim or resolve.
_Avoid_: Notification, notice, warning

**Task**:
An action a role must take, claimed by one person before acting and resolved by doing it.
_Avoid_: Ticket, to-do, job, work item, notification intent

**Exception**:
A departure from plan that needs a decision, such as a shortfall, surplus, damage or a revised order already in production; always raised as a task.
_Avoid_: Incident, planning exception, problem, error

**Help request**:
A task an operator raises from their station to ask for instructions or help.
_Avoid_: Support ticket, call, andon

**Escalation**:
A task passed to the supervisor because nobody claimed it in time.
_Avoid_: Reminder, alarm
