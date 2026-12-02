import type { Meta, StoryObj } from "@storybook/react-vite";
import { ShellStory } from "./story-helpers";

const meta: Meta<typeof ShellStory> = {
  title: "Shell/Locales",
  component: ShellStory,
  args: { theme: "light", path: "/" },
};
export default meta;

type Story = StoryObj<typeof ShellStory>;

export const Persian: Story = { args: { locale: "fa" } };
export const English: Story = { args: { locale: "en" } };
/** Sorani keys exist but are not translated yet; English text shows inside an RTL layout. */
export const SoraniFallback: Story = { args: { locale: "ckb" } };
