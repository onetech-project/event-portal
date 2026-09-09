import { ContentIcon } from "@/components/icons/content-icon";

export function TriggerContent({ value }: { value: string }) {
  if (value === "") return <>No icon</>;
  return (
    <>
      <ContentIcon name={value} className="size-4" />
      {value}
    </>
  );
}
