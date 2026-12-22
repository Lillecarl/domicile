// A dialog whose rows come and go at once, so only the dialog's own height
// eases. Its choice's detail is longer than its row, and its footer's text
// leaves its button little room.

import { Button } from "@domicile-desktop/sdk-component-library/Button";
import {
  ChoiceList,
  RadioRow,
} from "@domicile-desktop/sdk-component-library/ChoiceRow";
import { ModalDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { useState } from "react";

const ROWS = Array.from(
  { length: 10 },
  (_, index) => `Row ${(index + 1).toString()}`,
);

export const GrowingDialogScene = () => {
  const [shown, setShown] = useState(false);
  return (
    <ModalDialog
      closeButton={false}
      footer={
        <>
          <span>Rows that come and go all at once, beside a button</span>
          <Button
            onClick={() => {
              setShown(!shown);
            }}
          >
            {shown ? "Hide all of the rows" : "Show all of the rows"}
          </Button>
        </>
      }
      open
      title="Rows"
    >
      <ChoiceList aria-label="Order" defaultValue="newest">
        <RadioRow
          detail="The row that came last is first, then the one before it, down to the oldest of them all."
          icon={undefined}
          name="Newest first"
          value="newest"
        />
      </ChoiceList>
      <div>{shown ? ROWS.map((row) => <p key={row}>{row}</p>) : "None"}</div>
    </ModalDialog>
  );
};
