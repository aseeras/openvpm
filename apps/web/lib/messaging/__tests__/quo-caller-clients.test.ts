import { describe, expect, it } from "vitest";
import {
  petDobFromAge,
  petSexFromText,
  tidyCallerName,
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
      petSex: null,
      petDob: null,
      reason: "Acupuncture for back pain",
      otherPhone: null,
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
        petSex: null,
        petDob: null,
        reason: null,
        otherPhone: "+18135550199",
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
    expect(text).toContain("Number they asked us to use: (813) 555-0199");
    expect(text).toContain("- Caller wants a house call.");
    expect(text).toContain(
      "Open the client: https://app.example.test/clients/abc",
    );
  });
});

describe("doubled names and addresses", () => {
  it("drops a first name repeated in the last name", () => {
    const fields = callerDetailsFromFields([
      { name: "First name", value: "Sam" },
      { name: "Last name", value: "Sam Rivera" },
      { name: "Address", value: "12 Palm Ave" },
      { name: "City and state", value: "Tampa, Florida 33602" },
      { name: "ZIP code", value: "33602" },
    ]);
    const tidy = tidyCallerName(fields);
    expect([tidy.firstName, tidy.lastName]).toEqual(["Sam", "Rivera"]);
    expect(tidy.address).toBe("12 Palm Ave, Tampa, Florida 33602");
  });

  it("splits a full name given as the first name", () => {
    const tidy = tidyCallerName(
      callerDetailsFromFields([{ name: "First name", value: "Jane Smith" }]),
    );
    expect([tidy.firstName, tidy.lastName]).toEqual(["Jane", "Smith"]);
  });
});

describe("pet sex and age", () => {
  it.each([
    ["Female, spayed", "female_spayed"],
    ["male", "male"],
    ["He is neutered", "male_neutered"],
    ["girl, not spayed", "female"],
    ["not sure", null],
  ])("%s → %s", (input, expected) => {
    expect(petSexFromText(input)).toBe(expected);
  });

  it("reads sex and spay/neuter from separate fields", () => {
    const details = callerDetailsFromFields([
      { name: "Pet sex", value: "Female" },
      { name: "Spayed or neutered?", value: "Yes" },
      { name: "Pet age", value: "10 years old" },
    ]);
    expect(details.petSex).toBe("female_spayed");
    expect(details.petDob).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("estimates a birth date from the age", () => {
    const now = new Date("2026-12-23T12:00:00Z");
    expect(petDobFromAge("10 years", now)).toBe("2016-12-23");
    expect(petDobFromAge("8 months old", now)).toBe("2026-04-23");
    expect(petDobFromAge("two and a half", now)).toBe("2024-06-23");
    expect(petDobFromAge("not sure", now)).toBeNull();
  });
});

describe("is this your number", () => {
  it("keeps a different number and ignores a yes", () => {
    expect(
      callerDetailsFromFields([
        { name: "Is this your number", value: "No, use 813-555-0199" },
      ]).otherPhone,
    ).toBe("+18135550199");
    expect(
      callerDetailsFromFields([{ name: "Is this your number", value: "Yes" }])
        .otherPhone,
    ).toBeNull();
  });
});
