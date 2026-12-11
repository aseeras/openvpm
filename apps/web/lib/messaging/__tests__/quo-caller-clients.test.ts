import { describe, expect, it } from "vitest";
import {
  callerClientsEnabled,
  callerDetailsFromFields,
  describeNewCallerClient,
  parseYesNo,
  speciesFromText,
  splitFullName,
} from "../quo-caller-clients";

describe("callerDetailsFromFields", () => {
  it("reads the details a phone agent collected, whatever it called them", () => {
    const details = callerDetailsFromFields([
      { name: "Caller's full name", value: "jane smith" },
      { name: "Email address", value: "Jane.Smith@Example.com" },
      { name: "Pet's name", value: "biscuit" },
      { name: "Type of pet", value: "Dog" },
      { name: "Breed", value: "Beagle" },
      { name: "Service address", value: "12 Palm Ave, Tampa FL 33602" },
      { name: "Reason for call", value: "Acupuncture for back pain" },
      { name: "OK to send text messages?", value: "Yes, that's fine" },
    ]);
    expect(details).toEqual({
      firstName: "Jane",
      lastName: "Smith",
      email: "jane.smith@example.com",
      address: "12 Palm Ave, Tampa FL 33602",
      petName: "Biscuit",
      petSpecies: "canine",
      petBreed: "Beagle",
      reason: "Acupuncture for back pain",
      smsConsent: true,
      smsConsentAnswer: "Yes, that's fine",
    });
  });

  it("keeps separate first and last names and ignores empty answers", () => {
    const details = callerDetailsFromFields([
      { name: "First name", value: "Maria" },
      { name: "Last name", value: "de la Cruz" },
      { name: "Email", value: "not provided" },
      { name: "Text message consent", value: "No" },
      { name: "Cat name", value: "Luna" },
    ]);
    expect(details.firstName).toBe("Maria");
    expect(details.lastName).toBe("De La Cruz");
    expect(details.email).toBeNull();
    expect(details.smsConsent).toBe(false);
    expect(details.petName).toBe("Luna");
    expect(details.petSpecies).toBe("feline");
  });

  it("rejects an email that is not an address", () => {
    expect(
      callerDetailsFromFields([{ name: "Email", value: "jane at gmail" }])
        .email,
    ).toBeNull();
  });
});

describe("parseYesNo", () => {
  it.each([
    ["Yes", true],
    ["yeah sure", true],
    ["Caller agreed to receive texts", true],
    ["No", false],
    ["no texts please", false],
    ["Caller does not want texts", false],
    ["Declined", false],
    ["not sure", null],
    ["", null],
    ["Not asked", null],
  ])("%s → %s", (input, expected) => {
    expect(parseYesNo(input)).toBe(expected);
  });
});

describe("names and species", () => {
  it("splits full names", () => {
    expect(splitFullName("Mrs. Ann Lee")).toEqual({
      firstName: "Ann",
      lastName: "Lee",
    });
    expect(splitFullName("Lee, Ann")).toEqual({
      firstName: "Ann",
      lastName: "Lee",
    });
    expect(splitFullName("Cher")).toEqual({
      firstName: "Cher",
      lastName: null,
    });
  });

  it("maps everyday words to species", () => {
    expect(speciesFromText("a puppy")).toBe("canine");
    expect(speciesFromText("kitten")).toBe("feline");
    expect(speciesFromText("bunny")).toBe("rabbit");
    expect(speciesFromText("hamster")).toBeNull();
  });
});

describe("callerClientsEnabled", () => {
  it("is off unless the practice turned it on", () => {
    expect(callerClientsEnabled(null)).toBe(false);
    expect(callerClientsEnabled({})).toBe(false);
    expect(callerClientsEnabled({ callerClients: { enabled: "yes" } })).toBe(
      false,
    );
    expect(callerClientsEnabled({ callerClients: { enabled: true } })).toBe(
      true,
    );
  });
});

describe("describeNewCallerClient", () => {
  it("writes the alert staff get by email", () => {
    const text = describeNewCallerClient({
      details: {
        firstName: "Jane",
        lastName: "Smith",
        email: "jane@example.com",
        address: null,
        petName: "Biscuit",
        petSpecies: "canine",
        petBreed: "Beagle",
        reason: null,
        smsConsent: true,
        smsConsentAnswer: "Yes",
      },
      phone: "+18135550123",
      occurredAt: new Date("2026-12-11T15:00:00Z"),
      summary: ["Caller wants a house call."],
      clientUrl: "https://app.example.test/clients/abc",
      possibleDuplicateName: null,
    });
    expect(text).toContain("Name: Jane Smith");
    expect(text).toContain("Phone: (813) 555-0123");
    expect(text).toContain("Pet: Biscuit (Beagle canine)");
    expect(text).toContain("OK to text: Yes, agreed on the call");
    expect(text).toContain("- Caller wants a house call.");
    expect(text).toContain(
      "Open the client: https://app.example.test/clients/abc",
    );
  });
});
