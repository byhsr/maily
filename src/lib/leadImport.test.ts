import { describe, expect, it } from "vitest";
import {
  detectEmailField,
  detectMapping,
  detectSequenceHeaders,
  mapRowsWith,
  sequenceStepProblems,
  validateSequenceRows,
} from "./leadImport";

describe("email detection", () => {
  it("finds the usual spellings of an email column", () => {
    const spellings = [
      "email",
      "Email",
      "E-mail",
      "Emails",
      "Email Address",
      "Work Email",
      "work-email",
      "WorkEmail",
      "Contact Email",
      "mail",
    ];
    for (const header of spellings) {
      expect(detectEmailField(["Name", header]), header).toBe(header);
    }
  });

  it("prefers the plain email column over a qualified one", () => {
    expect(detectEmailField(["Work Email", "Email"])).toBe("Email");
  });

  it("does not mistake a physical address or a name for an email", () => {
    expect(detectEmailField(["First Name", "Company", "Mailing Address"])).toBeUndefined();
  });

  it("maps names and company alongside the email", () => {
    const mapping = detectMapping(["First Name", "Last Name", "Company Name", "Work Email"]);
    expect(mapping).toEqual({
      email: "Work Email",
      first_name: "First Name",
      last_name: "Last Name",
      company: "Company Name",
    });
  });

  it("keeps the whole row and drops rows with no email", () => {
    const rows = mapRowsWith(
      [
        { "Work Email": "a@b.com", City: "Berlin" },
        { "Work Email": "", City: "Oslo" },
      ],
      "Imported",
      { email: "Work Email" }
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].email).toBe("a@b.com");
    expect(rows[0].custom_fields).toEqual({ "Work Email": "a@b.com", City: "Berlin" });
  });
});

describe("personalized sequence sheets", () => {
  it("finds email_1, Email 2, EMAIL3 in column order", () => {
    expect(detectSequenceHeaders(["email", "email_1", "Email 2", "EMAIL3", "email_address"])).toEqual([
      { sourceIndex: 1, header: "email_1" },
      { sourceIndex: 2, header: "Email 2" },
      { sourceIndex: 3, header: "EMAIL3" },
    ]);
  });

  it("does not treat a written-email column as the address", () => {
    expect(detectEmailField(["email_1", "email_2"])).toBeUndefined();
    expect(detectEmailField(["email_1", "email", "email_2"])).toBe("email");
  });

  it("accepts a row whose variables resolve and whose every email is written", () => {
    const sequence = detectSequenceHeaders(["email_1", "email_2"]);
    expect(
      validateSequenceRows(
        [
          {
            email: "ada@example.com",
            "First Name": "Ada",
            email_1: "Hi {{first_name}}, one question.",
            email_2: "Following up for {{company|your team}}.",
          },
        ],
        sequence,
        { email: "email", first_name: "First Name" }
      )
    ).toEqual([]);
  });

  it("skips only the blank or unresolved step, keeping the row", () => {
    const sequence = detectSequenceHeaders(["email_1", "email_2"]);
    const records = [
      { email: "ada@example.com", "First Name": "Ada", email_1: "Hi", email_2: "" },
      { email: "grace@example.com", "First Name": "Grace", email_1: "Hi {{company}}", email_2: "Again" },
    ];
    const mapping = { email: "email", first_name: "First Name" };
    // Neither row is dropped: both addresses are valid.
    expect(validateSequenceRows(records, sequence, mapping)).toEqual([]);
    const steps = sequenceStepProblems(records, sequence, mapping);
    expect(steps[0]).toMatchObject({ row: 2, sourceIndex: 2, reason: "empty" });
    expect(steps[1]).toMatchObject({
      row: 3,
      sourceIndex: 1,
      reason: "uses {{company}} with no value",
    });
  });
});
