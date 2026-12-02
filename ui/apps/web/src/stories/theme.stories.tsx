import type { Meta, StoryObj } from "@storybook/react-vite";
import { useLayoutEffect } from "react";

const SWATCHES = [
  "background",
  "foreground",
  "card",
  "primary",
  "secondary",
  "muted-foreground",
  "border",
  "ring",
  "destructive",
] as const;

/** Token swatches for one theme; every value comes from tokens.css. */
function TokenSheet({ theme }: { theme: "light" | "dark" | "hc" }) {
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return (
    <div className="grid grid-cols-3 gap-3 bg-background p-6 text-foreground md:grid-cols-5" dir="ltr" lang="en">
      {SWATCHES.map((name) => (
        <figure key={name} className="m-0 flex flex-col gap-2">
          <div className="h-14 rounded-md border" style={{ background: `var(--${name})` }} />
          <figcaption className="font-mono text-sm">--{name}</figcaption>
        </figure>
      ))}
    </div>
  );
}

const meta: Meta<typeof TokenSheet> = { title: "Tokens/Themes", component: TokenSheet };
export default meta;

type Story = StoryObj<typeof TokenSheet>;

export const Light: Story = { args: { theme: "light" } };
export const Dark: Story = { args: { theme: "dark" } };
export const HighContrast: Story = { args: { theme: "hc" } };
