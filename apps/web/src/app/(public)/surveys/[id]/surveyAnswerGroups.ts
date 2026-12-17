export type GroupedTextAnswer = { label: string; answers: string[] };

export function groupMultiTextAnswers(labels: string[], answers: string[]): GroupedTextAnswer[] {
  const uniqueLabels = [...new Set(labels)];
  const groups = new Map<string, string[]>();
  for (const label of uniqueLabels) groups.set(label, []);
  const ungrouped: string[] = [];
  const labelsByLength = [...uniqueLabels].sort((a, b) => b.length - a.length);

  for (const answer of answers) {
    let currentLabel: string | undefined;
    let currentLines: string[] = [];
    const flush = () => {
      if (!currentLines.length) return;
      const value = currentLines.join("\n");
      if (!value.trim()) return;
      if (currentLabel !== undefined) groups.get(currentLabel)?.push(value);
      else ungrouped.push(value);
    };

    for (const line of answer.split("\n")) {
      const label = labelsByLength.find((option) => line.startsWith(option + "："));
      if (label) {
        flush();
        currentLabel = label;
        currentLines = [line.slice(label.length + 1)];
      } else {
        currentLines.push(line);
      }
    }
    flush();
  }

  const grouped = uniqueLabels.flatMap((label) => {
    const values = groups.get(label) ?? [];
    return values.length > 0 ? [{ label, answers: values }] : [];
  });
  return ungrouped.length > 0
    ? [...grouped, { label: "其他回答（未識別欄位）", answers: ungrouped }]
    : grouped;
}
