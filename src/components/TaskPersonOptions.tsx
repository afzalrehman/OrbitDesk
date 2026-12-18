import { allPeople, assigneeLabel, noPerson, requesterLabel, type PersonField, type PersonOption } from "../utils/taskPeople";

export default function TaskPersonOptions({ field, options, selected }: {
  field: PersonField;
  options: PersonOption[];
  selected: string;
}) {
  const assigning = field === "assigned_to";
  return <>
    <option value={allPeople}>{assigning ? "All assignees" : "All requesters"}</option>
    {options.map(({ key, name }) => <option key={key} value={key}>{name}</option>)}
    {selected && selected !== noPerson && !options.some(({ key }) => key === selected) &&
      <option value={selected}>{selected.replace(/^name:/, "")}</option>}
    <option value={noPerson}>{assigning ? assigneeLabel : requesterLabel}</option>
  </>;
}
