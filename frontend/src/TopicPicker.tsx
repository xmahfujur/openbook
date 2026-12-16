import { tr } from "./translate";
import {
  BookOpen,
  Camera,
  Check,
  Clapperboard,
  CodeXml,
  Dumbbell,
  Gamepad2,
  GraduationCap,
  Leaf,
  Music2,
  Palette,
  Plane,
  Shirt,
  Trophy,
  Utensils,
  BriefcaseBusiness,
  Orbit,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

const icons: Record<string, LucideIcon> = {
  Technology: CodeXml,
  Sports: Trophy,
  Food: Utensils,
  Travel: Plane,
  Photography: Camera,
  Music: Music2,
  "Movies & TV": Clapperboard,
  Gaming: Gamepad2,
  "Art & design": Palette,
  Books: BookOpen,
  Education: GraduationCap,
  Business: BriefcaseBusiness,
  Science: Orbit,
  Nature: Leaf,
  Fitness: Dumbbell,
  Fashion: Shirt,
};

export function TopicPicker({
  options,
  topics,
  select,
  disabled = false,
}: {
  options: string[];
  topics: string[];
  select: (topics: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={tr("Interests")} className="topicGrid">
      {options.map((name) => {
        const Icon = icons[name] || Sparkles;
        const chosen = topics.includes(name);
        return (
          <button
            type="button"
            key={name}
            aria-pressed={chosen}
            disabled={disabled}
            onClick={() =>
              select(
                chosen ? topics.filter((t) => t !== name) : [...topics, name],
              )
            }
          >
            <Icon />
            <span>{tr(name)}</span>
            {chosen && <Check className="topicCheck" />}
          </button>
        );
      })}
    </div>
  );
}
