import React from "react";
import { Inline, Spinner, Text } from "@forge/react";

// A spinner's label is read only by screen readers, so the words are also shown: a person sees what is loading, not a lone dot.
export function Loading({ label }) {
  return (
    <Inline space="space.100" alignBlock="center">
      <Spinner size="small" label={label} />
      <Text>{label}…</Text>
    </Inline>
  );
}
