import React from "react";
import {
  BarChart3,
  BookOpen,
  CalendarClock,
  Code2,
  FileText,
  Gamepad2,
  Globe,
  GraduationCap,
  Image as ImageIcon,
  Languages,
  ListCollapse,
  Network,
  PenLine,
  Puzzle,
  SearchCheck,
  Sigma,
  Sparkles,
  Terminal,
} from "lucide-react";

const SKILL_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  Terminal,
  Code2,
  Gamepad2,
  BarChart3,
  SearchCheck,
  Network,
  Sigma,
  BookOpen,
  Languages,
  PenLine,
  ListCollapse,
  GraduationCap,
  Sparkles,
  ImageIcon,
  FileText,
  CalendarClock,
  Globe,
  Puzzle,
};

export function SkillIcon({
  icon,
  className = "w-3.5 h-3.5",
}: {
  icon?: string;
  className?: string;
}) {
  const IconComp = (icon && SKILL_ICON_MAP[icon]) || Puzzle;
  return <IconComp className={className} />;
}
