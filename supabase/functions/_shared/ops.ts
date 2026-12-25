export function operationalLog(event: {
  task: string;
  state: string;
  queueAgeSec?: number;
  chatId?: number;
  text?: string;
}) {
  return JSON.stringify({
    task: event.task,
    state: event.state,
    queueAgeSec: event.queueAgeSec ?? 0,
  });
}
export function retentionCutoff(today: string, days: number) {
  const date = new Date(today + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}
