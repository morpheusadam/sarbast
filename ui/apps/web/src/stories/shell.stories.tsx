import type { Meta, StoryObj } from "@storybook/react-vite";
import { ShellStory } from "./story-helpers";

const meta: Meta<typeof ShellStory> = {
  title: "Shell/Hello shell",
  component: ShellStory,
  args: { locale: "fa", theme: "light", path: "/" },
  argTypes: {
    locale: { control: "inline-radio", options: ["fa", "en", "ckb", "ar", "tr"] },
    theme: { control: "inline-radio", options: ["light", "dark", "hc"] },
    path: { control: "select", options: ["/", "/counter", "/sell", "/more"] },
  },
};
export default meta;

type Story = StoryObj<typeof ShellStory>;

export const PersianLight: Story = {};
export const PersianDark: Story = { args: { theme: "dark" } };
export const HighContrast: Story = { args: { theme: "hc" } };
export const Counter: Story = { args: { path: "/counter" } };
