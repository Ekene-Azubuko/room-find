import { useEffect, useState, useRef, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useApi } from "../api/ApiContext";
import { useAuth } from "../api/AuthContext";
import { ApiError, type Recommendation } from "../api/client";
import { RecommendationCard } from "../components/RecommendationCard";
import { Icon } from "../components/Icon";
import {
  filterRecommendations,
  lifestyleFilters,
  moveInLabel,
  recommendationAreas,
  readFilters,
} from "./discovery";

/** Browse eligible recommendations with optional filters over the fetched source list. */
export function Home() {
  const api = useApi();
  const auth = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [recommendations, setRecommendations] = useState<Recommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [mobile, setMobile] = useState(
    () => window.matchMedia("(max-width: 560px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(max-width: 560px)");
    const update = () => setMobile(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const areas = recommendationAreas(recommendations);
  const filters = readFilters(params, areas);
  const results = filterRecommendations(recommendations, params);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api
      .recommendations()
      .then((data) => {
        if (active) setRecommendations(data.recommendations);
      })
      .catch((error) => {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          auth.setUser(null);
          navigate("/login", { replace: true });
        } else
          setError(
            error instanceof Error
              ? error.message
              : "Unable to load recommendations.",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, attempt]);
  /** Replace one single-value filter while retaining all other selections. */
  function setFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    next.delete(key);
    if (value) next.set(key, value);
    setParams(next, { replace: true });
  }
  /** Toggle one choice in a multi-select filter group. */
  function toggleFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    const selected = next.getAll(key);
    next.delete(key);
    for (const item of selected.filter((item) => item !== value))
      next.append(key, item);
    if (!selected.includes(value)) next.append(key, value);
    setParams(next, { replace: true });
  }
  const chips = [
    ...(filters.score > 0
      ? [
          {
            key: "score",
            value: "",
            label: `At least ${filters.score}% compatible`,
          },
        ]
      : []),
    ...filters.areas.map((area) => ({ key: "area", value: area, label: area })),
    ...filters.lifestyle.map((value) => ({
      key: "lifestyle",
      value,
      label: lifestyleFilters.find((filter) => filter.key === value)!.label,
    })),
    ...(filters.budget < 2500
      ? [
          {
            key: "budget",
            value: "",
            label: `Up to $${filters.budget.toLocaleString("en-US")}`,
          },
        ]
      : []),
    ...(filters.date
      ? [{ key: "date", value: "", label: `By ${moveInLabel(filters.date)}` }]
      : []),
  ];
  const budget = (
    <fieldset>
      <legend>Monthly budget</legend>
      <label className="budget-caption" htmlFor="budget-cap">
        {filters.budget === 2500
          ? "Any budget"
          : `Up to $${filters.budget.toLocaleString("en-US")}`}
      </label>
      <input
        id="budget-cap"
        aria-label="Maximum monthly budget"
        type="range"
        min="1000"
        max="2500"
        step="50"
        value={filters.budget}
        onChange={(event) =>
          setFilter(
            "budget",
            event.target.value === "2500" ? "" : event.target.value,
          )
        }
      />
      <div className="budget-endpoints">
        <span>$1,000</span>
        <span>Any</span>
      </div>
      <p className="filter-hint">Includes rent ranges that overlap your cap.</p>
    </fieldset>
  );
  const lifestyle = (
    <fieldset>
      <legend>Lifestyle</legend>
      {lifestyleFilters.map((filter) => (
        <label className="filter-check" key={filter.key}>
          <input
            type="checkbox"
            checked={filters.lifestyle.includes(filter.key)}
            onChange={() => toggleFilter("lifestyle", filter.key)}
          />
          {filter.label}
        </label>
      ))}
    </fieldset>
  );
  const location =
    (filters.areas.length > 1
      ? filters.areas.length + " areas"
      : filters.areas[0]) ||
    recommendations[0]?.roommate.housing?.city ||
    "Location";
  return (
    <main className="discovery-main" aria-label="Discover">
      <div
        className="discovery-filters"
        role="group"
        aria-label="Roommate filters"
      >
        <FilterMenu label={location} icon="pin">
          <fieldset>
            <legend>Location</legend>
            {!areas.length && <p>No neighborhoods available</p>}
            {areas.map((area) => (
              <label className="filter-check" key={area}>
                <input
                  type="checkbox"
                  checked={filters.areas.includes(area)}
                  onChange={() => toggleFilter("area", area)}
                />
                {area}
              </label>
            ))}
          </fieldset>
        </FilterMenu>
        <label className="move-control">
          <Icon name="calendar" />
          <select
            aria-label="Move in by"
            value={filters.date}
            onChange={(event) => setFilter("date", event.target.value)}
          >
            <option value="">Move-in date</option>
            <option value="2027-01-15">
              {mobile ? "By 1/15/27" : "By Jan 15, 2027"}
            </option>
            <option value="2027-02-01">
              {mobile ? "By 2/1/27" : "By Feb 1, 2027"}
            </option>
            <option value="2027-02-15">
              {mobile ? "By 2/15/27" : "By Feb 15, 2027"}
            </option>
          </select>
        </label>
        {!mobile && (
          <>
            <FilterMenu
              label={
                filters.budget === 2500
                  ? "Any budget"
                  : "Up to $" + filters.budget.toLocaleString("en-US")
              }
              icon="money"
            >
              {budget}
            </FilterMenu>
            <FilterMenu label="Lifestyle" icon="home">
              {lifestyle}
            </FilterMenu>
          </>
        )}
        <FilterMenu label={mobile ? "Filters" : "More filters"}>
          {mobile && (
            <>
              {budget}
              {lifestyle}
            </>
          )}
          <fieldset>
            <legend>Minimum compatibility</legend>
            <label className="budget-caption" htmlFor="compatibility-min">
              {filters.score > 0 ? `At least ${filters.score}%` : "Any score"}
            </label>
            <input
              id="compatibility-min"
              aria-label="Minimum compatibility"
              type="range"
              min="0"
              max="100"
              step="1"
              value={filters.score}
              onChange={(event) =>
                setFilter(
                  "score",
                  event.target.value === "0" ? "" : event.target.value,
                )
              }
            />
            <div className="budget-endpoints">
              <span>Any</span>
              <span>100%</span>
            </div>
          </fieldset>
          <div className="filter-heading">
            <Link className="edit-preferences" to="/app/filters">
              Roommate Filters <Icon name="arrow" />
            </Link>

            <button className="text-button" onClick={() => setParams({})}>
              Reset
            </button>
          </div>
        </FilterMenu>
        <label className="sort-label">
          <span>Sort by</span>
          <select
            aria-label="Sort roommates"
            value={filters.sort}
            onChange={(event) => setFilter("sort", event.target.value)}
          >
            <option value="default">Best match</option>
            <option value="name">Name</option>
            <option value="budget">Lowest budget</option>
            <option value="move">Earliest move-in</option>
          </select>
        </label>
      </div>
      <div className="filter-chips">
        {chips.map((chip) => (
          <button
            key={`${chip.key}-${chip.value}`}
            onClick={() =>
              chip.value
                ? toggleFilter(chip.key, chip.value)
                : setFilter(chip.key, "")
            }
            aria-label={`Remove ${chip.label} filter`}
          >
            {chip.label}
            <Icon name="close" />
          </button>
        ))}
      </div>
      {loading ? (
        <div className="discovery-empty" role="status">
          Finding your people…
        </div>
      ) : error ? (
        <div className="discovery-empty">
          <p role="alert">{error}</p>
          <button
            className="button primary"
            onClick={() => setAttempt(attempt + 1)}
          >
            Try again
          </button>
        </div>
      ) : (
        <RecommendationResults
          recommendations={recommendations}
          results={results}
          search={params.toString()}
          resetFilters={() => setParams({})}
          viewerId={auth.user!.id}
        />
      )}
    </main>
  );
}

/** Keep focus and outside-click dismissal local to each filter dropdown. */
function FilterMenu({
  label,
  icon,
  children,
}: {
  label: string;
  icon?: "pin" | "money" | "home";
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    /** Close when moving to another control, including by keyboard. */
    function dismiss(event: Event) {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);
  return (
    <div
      ref={menu}
      className="filter-menu"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          menu.current?.querySelector("button")?.focus();
        }
      }}
    >
      <button
        aria-expanded={open}
        className={icon ? "filter-select" : "button primary"}
        onClick={() => setOpen(!open)}
      >
        {icon ? (
          <Icon name={icon} />
        ) : (
          <span className="icon adjustments" aria-hidden="true" />
        )}
        <span title={label}>{label}</span>
        {icon && <Icon name="chevronDown" />}
      </button>
      {open && <div className="filter-panel">{children}</div>}
    </div>
  );
}

/** Render eligible cards or the distinct actions for backend and filter empty states. */
export function RecommendationResults({
  recommendations,
  results,
  search,
  resetFilters,
  viewerId,
}: {
  recommendations: Recommendation[];
  results: Recommendation[];
  search: string;
  resetFilters: () => void;
  viewerId: number;
}) {
  return (
    <>
      {!results.length && (
        <div className="discovery-empty">
          <Icon name="search" />
          <h2>
            {recommendations.length
              ? "No recommendations match these filters"
              : "No recommendations available yet"}
          </h2>
          <p>
            {recommendations.length
              ? "Clear your filters to see all recommendations."
              : "Set up or edit your profile so we can find roommates in your city. Check your housing details and complete any missing answers in Roommate Filters."}
          </p>
          {recommendations.length > 0 ? (
            <button className="button primary" onClick={() => resetFilters()}>
              Clear filters
            </button>
          ) : (
            <div className="discovery-empty-actions">
              <Link className="button primary" to="/setup">
                Set up or edit profile
              </Link>
              <Link className="button secondary" to="/app/filters">
                Edit preferences
              </Link>
            </div>
          )}
        </div>
      )}
      <div className="roommate-grid">
        {results.map((item) => (
          <RecommendationCard
            key={viewerId + ":" + item.roommate.id}
            roommate={item.roommate}
            compatibility={item}
            viewerId={viewerId}
            search={search}
          />
        ))}
      </div>
    </>
  );
}
