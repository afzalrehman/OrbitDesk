import { useId, useRef, useState } from "react";
import { Eye, List, Pencil } from "lucide-react";

const bulletPattern = /^\s*[-*•]\s+/;

export default function TaskDescriptionInput({ initialValue, name = "description", label = "Description", placeholder = "Add context, notes, or steps..." }: {
  initialValue: string;
  name?: string;
  label?: string;
  placeholder?: string;
}) {
  const fieldId = useId();
  const [value, setValue] = useState(initialValue);
  const [preview, setPreview] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);

  const addBullets = () => {
    const field = input.current;
    if (!field) return;
    const start = field.selectionStart ? value.lastIndexOf("\n", field.selectionStart - 1) + 1 : 0;
    const endsAtNewLine = field.selectionEnd > field.selectionStart && value[field.selectionEnd - 1] === "\n";
    const nextBreak = value.indexOf("\n", field.selectionEnd - Number(endsAtNewLine));
    const end = nextBreak < 0 ? value.length : nextBreak;
    const lines = value.slice(start, end).split("\n");
    const remove = lines.every((line) => bulletPattern.test(line));
    const updated = lines.map((line) => remove ? line.replace(bulletPattern, "") : bulletPattern.test(line) ? line : "- " + line).join("\n");
    field.setRangeText(updated, start, end, lines.length === 1 ? "end" : "select");
    setValue(field.value);
    field.focus();
  };

  const continueBullet = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    const field = event.currentTarget;
    if (field.selectionStart !== field.selectionEnd) return;
    const start = field.selectionStart ? value.lastIndexOf("\n", field.selectionStart - 1) + 1 : 0;
    const prefix = value.slice(start, field.selectionStart);
    if (!bulletPattern.test(prefix)) return;
    const markerOnly = !prefix.replace(bulletPattern, "").trim() &&
      (field.selectionStart === value.length || value[field.selectionStart] === "\n");
    event.preventDefault();
    field.setRangeText(markerOnly ? "" : "\n- ", markerOnly ? start : field.selectionStart, field.selectionEnd, "end");
    setValue(field.value);
  };

  return (
    <div className="task-description-field">
      <div className="task-description-tools">
        <label htmlFor={fieldId}>{label}</label>
        <div className="work-actions">
          {!preview && <button type="button" className="work-button quiet" onMouseDown={(event) => event.preventDefault()} onClick={addBullets}
            title="Toggle bullet points on the selected lines"><List size={15} /> Bullets</button>}
          <button type="button" className="work-button quiet" onClick={() => setPreview(!preview)} title={preview ? "Edit description" : "Preview formatted description"}>
            {preview ? <Pencil size={14} /> : <Eye size={15} />}{preview ? "Edit" : "Preview"}
          </button>
        </div>
      </div>
      <textarea ref={input} id={fieldId} name={name} rows={4}
        className={preview ? "hidden" : undefined} maxLength={8000}
        value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={continueBullet}
        placeholder={placeholder} />
      {preview && <DescriptionPreview value={value} />}
    </div>
  );
}

export function DescriptionPreview({ value }: { value: string }) {
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const line of value.split("\n")) {
    const list = bulletPattern.test(line);
    const last = blocks.at(-1);
    const text = list ? line.replace(bulletPattern, "") : line;
    if (last && last.list === list) last.lines.push(text);
    else blocks.push({ list, lines: [text] });
  }
  return (
    <div className="task-description-preview" aria-label="Description preview">
      {value.trim() ? blocks.map((block, index) => block.list
        ? <ul key={index}>{block.lines.map((line, position) => <li key={position}>{line}</li>)}</ul>
        : <p key={index}>{block.lines.join("\n")}</p>) : <p className="work-muted">No description yet.</p>}
    </div>
  );
}
