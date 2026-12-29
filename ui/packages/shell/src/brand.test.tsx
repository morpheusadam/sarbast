import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { BrandMark } from "./brand";

afterEach(cleanup);

// the sign-in and loading screens of the real app draw the mark outside every provider
it("draws without a server connection", () => {
  const { container } = render(<BrandMark />);
  expect(container.querySelector("svg")).toBeTruthy();
});
