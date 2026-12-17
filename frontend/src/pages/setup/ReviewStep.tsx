import type { Housing } from "../../api/client";
import { Icon } from "../../components/Icon";
import type { Detail, ProfileDraft } from "./options";

/** Group the saved personal answers and provide links back to their editing steps. */
export function ReviewStep({
  details,
  profile,
  housing,
  photoUrl,
  goToStep,
}: {
  details: Detail[];
  profile: ProfileDraft;
  housing: Housing;
  photoUrl: string;
  goToStep: (step: number) => void;
}) {
  return (
    <>
      <section className="surface review-card">
        <div className="review-title">
          <div>
            <span className="review-badge">YOUR ANSWERS</span>
            <h2>Your profile and housing</h2>
          </div>
          <span>{details.length} items</span>
        </div>
        {details.map((detail) => (
          <div className="review-item" key={detail.label}>
            <span className="review-item-icon">
              <Icon name="sparkles" />
            </span>
            <div>
              <span>{detail.label}</span>
              <strong>{detail.value}</strong>
            </div>
            <button
              type="button"
              className="edit-button"
              aria-label={`Edit ${detail.label}`}
              onClick={() => goToStep(detail.step)}
            >
              <Icon name="edit" />
              Edit
            </button>
          </div>
        ))}
      </section>
      <section className="surface profile-summary">
        <img src={photoUrl} alt="Your profile" />
        <div>
          <h2>
            {profile.full_name || "Your profile"}
            {profile.age && `, ${profile.age}`}
          </h2>
          <p>
            {profile.occupation} · {housing.city}
          </p>
          {profile.bio && <p>{profile.bio}</p>}
        </div>
        <button
          className="edit-button"
          type="button"
          onClick={() => goToStep(1)}
        >
          <Icon name="edit" />
          Edit profile
        </button>
      </section>
    </>
  );
}
