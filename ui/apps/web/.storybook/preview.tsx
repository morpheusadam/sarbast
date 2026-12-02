import "@sarbast/ui-kit/styles.css";
import type { Preview } from "@storybook/react-vite";
import { applyInitialAttributes } from "@sarbast/shell";

applyInitialAttributes(document.documentElement, "web");

const preview: Preview = {
  parameters: {
    layout: "fullscreen",
    a11y: { test: "error" },
  },
};

export default preview;
