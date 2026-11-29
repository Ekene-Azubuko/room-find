import type { ComparisonField, Roommate } from "../api/client.ts";
import { answerLabel, initialChoices, type Question } from "./setup/options.ts";
import { lifestyleLabel, moveInLabel } from "./discovery.ts";

export const comparisonTopics: Record<string, string> = {
  neighborhood: "Neighborhood",
  budget: "Monthly budget",
  move_in_date: "Move-in date",
  lease_months: "Length of stay",
  cleanliness: "Cleanliness",
  noise: "Noise at home",
  sleep_schedule: "Sleep schedule",
  pets: "Pets",
  smoking: "Smoking",
  guests: "General guests",
  roommate_dynamic: "Roommate dynamic",
  daytime_visitors: "Daytime visitors",
  overnight_guests: "Overnight guests",
};

/** Explain the server's assessment without inferring a score from the answers. */
export function assessmentLabel(field: ComparisonField) {
  if (field.status === "passed") return "Must-have met · Not averaged";
  if (field.status === "no_preference") return "No preference · Not scored";
  if (field.status === "missing") return "Missing answer · Not assessed";
  if (field.status === "conflict") return "Must-have not met";
  return field.score === null
    ? "Not assessed"
    : `Flexible · ${Math.round(field.score * 100)}% fit`;
}

/** Label personal and roommate choices, preserving unknown versus unrestricted answers. */
export function comparisonAnswer(
  key: string,
  value: string | null | undefined,
  preference = false,
) {
  if (value == null) return "Not provided";
  if (value === "no_preference") return "No preference (any answer)";
  if (key in initialChoices)
    return answerLabel(key as Question, value, preference);
  return lifestyleLabel(key, value, true);
}

/** Describe a saved housing plan without presenting missing values as flexible choices. */
export function housingAnswer(field: string, housing: Roommate["housing"]) {
  if (!housing) return "Not provided";
  if (field === "budget") {
    const low = housing.budget_min;
    const high = housing.budget_max;
    if (low == null && high == null) return "Not provided";
    return `${low == null ? "Minimum not provided" : `$${Number(low).toLocaleString("en-US")}`} – ${high == null ? "maximum not provided" : `$${Number(high).toLocaleString("en-US")}`} / month`;
  }
  if (field === "move_in_date")
    return housing.move_in_date
      ? moveInLabel(housing.move_in_date)
      : "Not provided";
  if (field === "lease_months")
    return housing.lease_months == null
      ? "Not provided"
      : `${housing.lease_months} months`;
  return housing.neighborhood || "Not provided";
}
