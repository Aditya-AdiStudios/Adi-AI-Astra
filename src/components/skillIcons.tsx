import React from "react";
import {
  BarChart3,
  BookMarked,
  BookOpen,
  Box,
  CalendarClock,
  Clapperboard,
  Cloud,
  Code2,
  Database,
  FileCode2,
  FileText,
  Gamepad2,
  Globe,
  GraduationCap,
  Image as ImageIcon,
  Languages,
  Layout,
  ListCollapse,
  MessageCircle,
  Network,
  PenLine,
  Puzzle,
  SearchCheck,
  ShieldCheck,
  Sigma,
  Sparkles,
  Telescope,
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
  BookMarked,
  Languages,
  PenLine,
  ListCollapse,
  GraduationCap,
  MessageCircle,
  Sparkles,
  ImageIcon,
  FileText,
  FileCode2,
  CalendarClock,
  Globe,
  Telescope,
  ShieldCheck,
  Cloud,
  Box,
  Clapperboard,
  Database,
  Layout,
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
