import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useApi } from "../api/ApiContext";
import { useAuth } from "../api/AuthContext";
import {
  ApiError,
  type Answer,
  type Housing,
  type Profile,
} from "../api/client";
import { Icon, type IconName } from "../components/Icon";
import { QuestionList, type QuestionRow } from "../components/QuestionList";
import { Requirement, Scale } from "../components/PreferenceControls";
import { ReviewStep } from "./setup/ReviewStep";
import {
  steps,
  titles,
  answerLabel,
  editedAnswer,
  validBudgetAmount,
  cleanlinessValues,
  initialChoices,
  initialHousing,
  questionOptions,
  questionTitles,
  roommateQuestionTitles,
  type Question,
} from "./setup/options";

const personalLabels = {
  full_name: "Full name",
  age: "Age",
  life_stage: "I’m currently a",
  occupation: "Occupation or school",
  city: "Where are you looking?",
  bio: "A little about you",
};
const questionIcons: Record<string, IconName> = {
  full_name: "person",
  age: "birthday",
  life_stage: "graduation",
  occupation: "briefcase",
  bio: "text",
  cleanliness: "sparkles",
  noise: "volume",
  sleep_schedule: "moon",
  pets: "paw",
  roommate_dynamic: "people",
  smoking: "smoking",
  daytime_visitors: "sun",
  overnight_guests: "bed",
  neighborhood: "pin",
  budget: "money",
  move: "calendar",
  city: "pin",
};
const categories = ["profile", "housing", "lifestyle", "review"];

const housingLabels = {
  neighborhood: "Preferred neighborhood",
  budget: "Monthly budget",
  move: "Move-in & length of stay",
};

/** Edit saved profile answers or shared roommate preferences one question at a time. */
export function Setup({ filters = false }: { filters?: boolean }) {
  const api = useApi();
  const auth = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const requestedCategory =
    params.get("category") ||
    (params.get("step") === "4"
      ? "review"
      : params.get("step") === "2"
        ? "housing"
        : params.get("step") === "3"
          ? "lifestyle"
          : filters
            ? "housing"
            : "profile");
  const category = categories.includes(requestedCategory)
    ? requestedCategory
    : "profile";
  const step = categories.indexOf(category) + 1;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [housing, setHousing] = useState<Housing>(initialHousing);
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [priority, setPriority] = useState(false);
  const editorCategory = filters
    ? open?.includes(":")
      ? "lifestyle"
      : "housing"
    : category;
  const [photo, setPhoto] = useState<File | null>(null);

  /** Surface failures while sending expired sessions to sign in. */
  function failure(error: unknown) {
    if (error instanceof ApiError && error.status === 401) {
      auth.setUser(null);
      navigate("/login", { replace: true });
    } else
      setError(
        error instanceof Error ? error.message : "Unable to save your answer.",
      );
  }
  /** Read the same persisted fields for Profile and Roommate Filters. */
  async function load() {
    setLoading(true);
    setError("");
    try {
      const [person, home, lifestyle] = await Promise.all([
        api.profile(),
        api.housing(),
        api.lifestyle(),
      ]);
      setProfile(person.profile);
      setHousing({ ...initialHousing, ...home.housing });
      setAnswers(lifestyle.answers);
    } catch (error) {
      failure(error);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [api]);
  useEffect(() => {
    // Browser back/forward can change sections while an editor has an unsaved draft.
    setOpen(null);
    setError("");
  }, [category]);
  /** Find a saved pair without inferring expectations from personal habits. */
  function answer(key: string) {
    return (
      answers.find((item) => item.question_key === key) || {
        question_key: key,
        own_answer: null,
        roommate_answer: null,
        is_requirement: false,
      }
    );
  }
  /** Start an isolated draft so cancellation never changes saved answers. */
  function edit(id: string) {
    setError("");
    setPhoto(null);
    if (id.includes(":")) {
      const [key, side] = id.split(":");
      const saved = answer(key);
      setDraft({
        value:
          (side === "own" ? saved.own_answer : saved.roommate_answer) || "",
      });
      setPriority(saved.is_requirement);
    } else if (filters || category === "housing") {
      setDraft(
        Object.fromEntries(
          Object.entries(housing).map(([key, value]) => [
            key,
            value == null ? "" : String(value),
          ]),
        ),
      );
      setPriority(
        id === "budget"
          ? housing.budget_is_requirement
          : housing.neighborhood_is_requirement,
      );
    } else
      setDraft({
        value: String(
          id === "city"
            ? housing.city || ""
            : (profile?.[id as keyof Profile] ?? ""),
        ),
      });
    setOpen(id);
  }
  /** Update one local editor value. */
  function change(key: string, value: string) {
    setDraft((current) => ({ ...current, [key]: value }));
  }
  /** Discard the editor draft and return focus to its row. */
  function close() {
    setOpen(null);
    setError("");
    setPhoto(null);
  }
  /** Persist only the edited field and its existing paired data. */
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!open) return;
    setBusy(true);
    setError("");
    try {
      if (editorCategory === "lifestyle") {
        const [key, side] = open.split(":");
        const saved = answer(key);
        const next = editedAnswer(
          saved,
          side,
          draft.value,
          filters ? priority : saved.is_requirement,
        );
        await api.saveAnswer(next);
        setAnswers((current) => [
          ...current.filter((item) => item.question_key !== key),
          next,
        ]);
      } else if (editorCategory === "housing") {
        let patch: Partial<Housing>;
        if (open === "budget") {
          if (Number(draft.budget_min) > Number(draft.budget_max))
            throw new Error(
              "Your minimum budget must not exceed your maximum budget.",
            );
          patch = {
            budget_min: draft.budget_min,
            budget_max: draft.budget_max,
            ...(filters ? { budget_is_requirement: priority } : {}),
          };
        } else if (open === "move")
          patch = {
            move_in_date: draft.move_in_date,
            lease_months: Number(draft.lease_months || 12),
            ...(filters
              ? {
                  move_in_is_requirement:
                    draft.move_in_is_requirement === "true",
                  lease_is_requirement: draft.lease_is_requirement === "true",
                }
              : {}),
          };
        else
          patch = {
            neighborhood: draft.neighborhood.trim() || null,
            ...(filters ? { neighborhood_is_requirement: priority } : {}),
          };
        await api.saveHousing(patch);
        setHousing((current) => ({ ...current, ...patch }));
      } else if (open === "photo") {
        if (photo) {
          const result = await api.uploadPhoto(photo);
          const photoUrl = `/api/profile/photo?v=${Date.now()}`;
          setProfile({ ...result.profile, photo_url: photoUrl });
          auth.setPhotoUrl(photoUrl);
        }
      } else if (open === "city") {
        const city = draft.value.trim() || null;
        await api.saveHousing({ city });
        setHousing((current) => ({ ...current, city }));
      } else {
        const value =
          open === "age"
            ? Number(draft.value)
            : open === "full_name"
              ? draft.value.trim()
              : draft.value;
        await api.saveProfile({ [open]: value });
        setProfile((current) =>
          current ? { ...current, [open]: value } : current,
        );
      }
      close();
    } catch (error) {
      failure(error);
    } finally {
      setBusy(false);
    }
  }
  /** Complete onboarding using the existing server validation. */
  async function complete() {
    setBusy(true);
    setError("");
    try {
      if (
        !profile?.full_name?.trim() ||
        !profile.age ||
        !profile.life_stage ||
        !profile.occupation ||
        !housing.city ||
        !housing.neighborhood
      )
        throw new Error(
          "Please finish your required profile and housing answers before finding matches.",
        );
      await api.complete();
      navigate("/app");
    } catch (error) {
      failure(error);
    } finally {
      setBusy(false);
    }
  }

  const housingRows: QuestionRow[] = Object.entries(housingLabels).map(
    ([id, label]) => ({
      id,
      label,
      group: "Housing",
      icon: questionIcons[id],
      answer:
        id === "budget"
          ? housing.budget_min != null &&
            housing.budget_min !== "" &&
            housing.budget_max != null &&
            housing.budget_max !== ""
            ? `$${housing.budget_min}–$${housing.budget_max}`
            : ""
          : id === "move"
            ? `${housing.move_in_date || "Add move-in date"} · ${housing.lease_months || 12} months`
            : housing.neighborhood || "",
    }),
  );
  const lifestyleRows: QuestionRow[] = (
    Object.keys(initialChoices) as Question[]
  ).map((key) => {
    const side = filters ? "roommate" : "own";
    const value = filters ? answer(key).roommate_answer : answer(key).own_answer;
    return {
      id: `${key}:${side}`,
      group: "Lifestyle",
      icon: questionIcons[key],
      label: filters ? roommateQuestionTitles[key] : questionTitles[key],
      answer: value ? answerLabel(key, value, filters) : "",
    };
  });
  const rows: QuestionRow[] = filters
    ? [...housingRows, ...lifestyleRows]
    : category === "housing"
      ? housingRows
      : category === "lifestyle"
        ? lifestyleRows
        : [
            {
              id: "photo",
              label: "Profile photo",
              icon: "camera",
              answer: profile?.photo_url ? "Photo added" : "",
            },
            ...Object.entries(personalLabels).map(([id, label]) => ({
              id,
              label,
              icon: questionIcons[id] || ("edit" as IconName),
              answer: String(
                id === "city"
                  ? housing.city || ""
                  : (profile?.[id as keyof Profile] ?? ""),
              ),
            })),
          ];
  let control: ReactNode;
  let validPreference = false;
  if (open && editorCategory === "lifestyle") {
    const [rawKey, side] = open.split(":");
    const key = rawKey as Question;
    validPreference =
      side === "roommate" &&
      draft.value !== "no_preference" &&
      questionOptions(key, true).some(([value]) => value === draft.value);
    control = (
      <>
        {side === "own" && key === "cleanliness" ? (
          <Scale
            title="Your cleanliness habits (1–5)"
            description="How do you usually keep shared spaces?"
            ends={["Relaxed", "Very tidy"]}
            value={String(cleanlinessValues.indexOf(draft.value) + 1)}
            onChange={(value) =>
              change("value", cleanlinessValues[Number(value) - 1])
            }
          />
        ) : (
          <label>
            {side === "roommate" ? "Your preference" : "Your answer"}
            <select
              value={draft.value}
              onChange={(event) => {
                change("value", event.target.value);
                if (
                  !event.target.value ||
                  event.target.value === "no_preference"
                )
                  setPriority(false);
              }}
            >
              <option value="">Not provided</option>
              {questionOptions(key, side === "roommate").map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </label>
        )}
        {key === "cleanliness" && (
          <ol>
            {questionOptions(key).map(([value, label]) => (
              <li key={value}>{label.replace(/^\d\. /, "")}</li>
            ))}
          </ol>
        )}
      </>
    );
  } else if (editorCategory === "housing") {
    validPreference =
      open === "budget"
        ? validBudgetAmount(draft.budget_min) &&
          validBudgetAmount(draft.budget_max) &&
          Number(draft.budget_min) <= Number(draft.budget_max)
        : !!draft.neighborhood?.trim();
    control =
      open === "budget" ? (
        <>
          <p>Your share of rent, before utilities.</p>
          <div className="budget-fields">
            {["budget_min", "budget_max"].map((key) => (
              <label key={key}>
                {key === "budget_min"
                  ? "Minimum monthly budget"
                  : "Maximum monthly budget"}
                <input
                  type="number"
                  min={0}
                  max={99999999.99}
                  step="0.01"
                  required
                  value={draft[key]}
                  onChange={(event) => change(key, event.target.value)}
                />
              </label>
            ))}
          </div>
        </>
      ) : open === "move" ? (
        <>
          <p>We’ll show people on a similar timeline.</p>
          <label>
            Move-in date
            <input
              type="date"
              required
              value={draft.move_in_date}
              onChange={(event) => change("move_in_date", event.target.value)}
            />
          </label>
          <label>
            Length of stay
            <select
              value={draft.lease_months || 12}
              onChange={(event) => change("lease_months", event.target.value)}
            >
              {Array.from(
                new Set([
                  3,
                  6,
                  9,
                  12,
                  18,
                  24,
                  Number(housing.lease_months || 12),
                ]),
              )
                .sort((a, b) => a - b)
                .map((months) => (
                  <option key={months} value={months}>
                    {months} months
                  </option>
                ))}
            </select>
          </label>
          {filters && draft.move_in_date && (
            <div className="editor-priority">
              <p>How important is this preference?</p>
              <span>Move-in date</span>
              <Requirement
                label="Move-in date"
                value={draft.move_in_is_requirement === "true"}
                onChange={(value) =>
                  change("move_in_is_requirement", String(value))
                }
              />
              <span>Length of stay</span>
              <Requirement
                label="Length of stay"
                value={draft.lease_is_requirement === "true"}
                onChange={(value) =>
                  change("lease_is_requirement", String(value))
                }
              />
            </div>
          )}
        </>
      ) : (
        <label>
          Where would you like to live?
          <input
            maxLength={200}
            required
            placeholder="Your preferred neighborhoods"
            value={draft.neighborhood || ""}
            onChange={(event) => change("neighborhood", event.target.value)}
          />
        </label>
      );
  } else if (open === "photo")
    control = (
      <>
        <img
          className="editor-avatar"
          src={profile?.photo_url || "/images/silhouette.svg"}
          alt="Profile photo"
        />
        <label>
          Change photo
          <input
            type="file"
            accept="image/jpeg,image/png"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (
                file &&
                (!["image/jpeg", "image/png"].includes(file.type) ||
                  file.size > 5 * 1024 * 1024)
              ) {
                setError("Choose a JPG or PNG photo, 5 MB or smaller.");
                event.target.value = "";
                setPhoto(null);
              } else {
                setPhoto(file || null);
                setError("");
              }
            }}
          />
        </label>
        <p>JPG or PNG · Max 5 MB</p>
      </>
    );
  else if (open === "life_stage")
    control = (
      <label>
        I’m currently a
        <select
          required
          value={draft.value}
          onChange={(event) => change("value", event.target.value)}
        >
          <option value="" disabled>
            Select an option
          </option>
          {[
            "Student",
            "Young professional",
            "Working professional",
            "Other",
          ].map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
    );
  else if (open === "bio")
    control = (
      <label>
        A little about you
        <textarea
          maxLength={240}
          rows={3}
          value={draft.value}
          onChange={(event) => change("value", event.target.value)}
          placeholder="A little about you and what makes a place feel like home…"
        />
        <span className="character-count">
          {draft.value?.length || 0} / 240 characters
        </span>
      </label>
    );
  else
    control = (
      <label>
        {rows.find((row) => row.id === open)?.label}
        <input
          name={open || undefined}
          type={open === "age" ? "number" : "text"}
          min={open === "age" ? 18 : undefined}
          max={open === "age" ? 120 : undefined}
          maxLength={100}
          autoComplete={open === "full_name" ? "name" : undefined}
          required
          value={draft.value || ""}
          onChange={(event) => change("value", event.target.value)}
        />
      </label>
    );

  const heading = (
    <div className="questionnaire-heading">
      {!filters && <p className="step-label">STEP {step} OF 4</p>}
      <h1>{filters ? "Roommate filters" : titles[step - 1]}</h1>
      {filters && <p>Tell us about the type of person you want to live with and what you’re looking for in a shared home.</p>}
    </div>
  );
  return (
    <div
      className={`questionnaire-shell ${filters ? "filters-questionnaire" : "profile-questionnaire"}`}
    >
      <nav className="questionnaire-navigation" aria-label="Profile and filter navigation">
        {!filters && (
          <ol className="question-progress" aria-label="Profile sections">
            {categories.map((name, index) => (
              <li key={name} className={index < step - 1 ? "visited" : ""}>
                <button
                  type="button"
                  disabled={busy}
                  aria-current={category === name ? "step" : undefined}
                  onClick={() => {
                    close();
                    setParams({ category: name });
                  }}
                >
                  <span className="step-circle">
                    {index < step - 1 ? <Icon name="check" /> : index + 1}
                  </span>
                  <span>{steps[index]}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
        <Link
          className="questionnaire-switch"
          to={filters ? "/setup" : "/app/filters"}
        >
          {filters ? "Your profile" : "Roommate Filters"}
        </Link>
      </nav>
      <main className="questionnaire-page">
        {loading ? (
          <p role="status">Loading your answers…</p>
        ) : !profile ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={load}>Try again</button>
          </>
        ) : (
          <>
            {!filters && category === "review" ? (
              <ReviewStep
                details={[
                  ...Object.entries(housingLabels).map(([id, label]) => ({
                    label,
                    value:
                      id === "neighborhood"
                        ? housing.neighborhood || "Not provided"
                        : id === "budget"
                          ? `${housing.budget_min || "—"}–${housing.budget_max || "—"}`
                          : `${housing.move_in_date || "Not provided"} · ${housing.lease_months || 12} months`,
                    required: false,
                    step: 2,
                  })),
                  ...(Object.keys(initialChoices) as Question[]).map(
                    (key) => ({
                      label: questionTitles[key],
                      value: answerLabel(key, answer(key).own_answer),
                      required: false,
                      step: 3,
                    }),
                  ),
                ]}
                profile={{
                  full_name: profile.full_name || "",
                  age: String(profile.age || ""),
                  life_stage: profile.life_stage || "",
                  occupation: profile.occupation || "",
                  bio: profile.bio || "",
                }}
                housing={housing}
                photoUrl={profile.photo_url || "/images/silhouette.svg"}
                goToStep={(step) =>
                  setParams({
                    category:
                      step === 1
                        ? "profile"
                        : step === 2
                          ? "housing"
                          : "lifestyle",
                  })
                }
              />
            ) : (
              <QuestionList
                rows={rows}
                heading={heading}
                grouped={filters}
                open={open}
                onOpen={edit}
                onClose={close}
                busy={busy}
              >
                <form onSubmit={save}>
                  <fieldset disabled={busy}>
                    <h2>{rows.find((row) => row.id === open)?.label}</h2>
                    {control}
                    {filters && validPreference && open !== "move" && (
                      <div className="editor-priority">
                        <p>How important is this preference?</p>
                        <Requirement
                          label={
                            rows.find((row) => row.id === open)?.label ||
                            "Preference"
                          }
                          value={priority}
                          onChange={setPriority}
                        />
                      </div>
                    )}
                    {error && (
                      <p role="alert" className="error-message">
                        {error}
                      </p>
                    )}
                    <div className="editor-actions">
                      <button
                        className="button secondary"
                        type="button"
                        onClick={close}
                      >
                        Cancel
                      </button>
                      <button className="button primary" type="submit">
                        {busy
                          ? "Saving…"
                          : filters
                            ? "Save preference"
                            : "Save answer"}
                      </button>
                    </div>
                  </fieldset>
                </form>
              </QuestionList>
            )}
            {!open && error && (
              <p className="error-message" role="alert">
                {error}
              </p>
            )}
            <div className="step-navigation">
              <Link className="button secondary" to="/app">
                Back to matches
              </Link>
              {!filters && (
                <button
                  className="button primary"
                  disabled={busy || !!open}
                  onClick={category === "review" ? complete : () => {
                    close();
                    setParams({ category: categories[step] });
                  }}
                >
                  {category === "review" ? "Find my matches" : "Next"}
                </button>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
