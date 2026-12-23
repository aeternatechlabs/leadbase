"use client";

import { useState } from "react";
import { Field, Input, controlClass } from "@leadbase/ui";
import { useAssignmentCapacity } from "@/lib/sourcing-api";

export function WorkDateField({
  value,
  onChange,
  ownerId,
}: {
  value: string;
  onChange: (value: string) => void;
  ownerId?: string;
}) {
  const [custom, setCustom] = useState(false);
  const capacity = useAssignmentCapacity(ownerId, value);
  return (
    <Field id="prospect-work-date" label="Work date">
      <select
        id="prospect-work-date"
        className={controlClass}
        value={custom ? "custom" : value}
        onChange={(event) => {
          const next = event.target.value;
          setCustom(next === "custom");
          onChange(next);
        }}
      >
        <option value="">Today if working, otherwise next working day</option>
        <option value="next">Next working day</option>
        <option value="custom">Choose a date</option>
      </select>
      {custom ? (
        <Input
          aria-label="Specific work date"
          type="date"
          value={value === "custom" ? "" : value}
          onChange={(event) => onChange(event.target.value || "custom")}
        />
      ) : null}
      {capacity.data ? (
        <p className="mt-2 text-13 text-text-muted" role="status">
          {capacity.data.room} can be assigned for {capacity.data.day}. {capacity.data.used} of{" "}
          {capacity.data.limit} new prospects assigned.{" "}
          {capacity.data.holdingLimit !== null
            ? `${capacity.data.untouched} of ${capacity.data.holdingLimit} untouched.`
            : ""}{" "}
          {capacity.data.hasOverride ? "Individual daily limit." : "Role daily limit."}
        </p>
      ) : null}
    </Field>
  );
}
