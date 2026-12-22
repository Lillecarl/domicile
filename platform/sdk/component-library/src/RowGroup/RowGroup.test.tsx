import { describe, expect, it } from "bun:test";
import { render, screen, within } from "@testing-library/react";

import { RowGroup } from "./RowGroup";

describe(RowGroup, () => {
  it("names itself a region with its heading when given a title", () => {
    render(
      <RowGroup title="Launcher">
        <span>row</span>
      </RowGroup>,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Launcher" }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Launcher" })).getByText("row"),
    ).toBeInTheDocument();
  });

  it("stays an unnamed section without a title", () => {
    render(
      <RowGroup>
        <span>row</span>
      </RowGroup>,
    );
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("puts a note under the rows and a control beside the title", () => {
    render(
      <RowGroup
        end={<button type="button">Add</button>}
        note="Starts with the desktop."
        title="Startup"
      >
        <span>row</span>
      </RowGroup>,
    );
    const group = within(screen.getByRole("region", { name: "Startup" }));
    expect(group.getByRole("button", { name: "Add" })).toBeInTheDocument();
    expect(group.getByText("Starts with the desktop.")).toBeInTheDocument();
  });
});
