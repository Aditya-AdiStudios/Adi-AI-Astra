export interface Greeting {
  id: string;
  title: string;
  subtitle: string;
  isCelebration?: boolean;
  emoji?: string;
}

export interface CelebrationGreetingCandidate {
  id: string;
  title: string; // Supports {firstName} placeholder or already personalized; brackets [] stripped
  subtitle: string;
  emoji?: string;
  dateKey?: string;
}

const stripBrackets = (text: string): string =>
  String(text || '').replace(/^\s*\[|\]\s*$/g, '').trim();

const formatTitle = (template: string, firstName: string | null): string => {
  const cleaned = stripBrackets(template);
  if (!firstName) {
    // If no first name, replace ", {firstName}" or " {firstName}" intelligently
    let result = cleaned.replace(/,\s*\{firstName\}/g, '');
    result = result.replace(/\s*\{firstName\}\s*/g, ' ');
    result = result.replace(/\s+\?/g, '?');
    result = result.replace(/\s+!/g, '!');
    return result.trim();
  }
  return cleaned.replace(/\{firstName\}/g, firstName);
};

export class GreetingManager {
  private static readonly FIRST_LAUNCH_KEY = 'adi_ai_first_launch_done';
  private static readonly LAST_GREETING_KEY = 'adi_ai_last_greeting_id';
  private static readonly CACHED_CELEBRATION_KEY = 'adi_ai_cached_celebration_greeting';

  // Cache the greeting per session so it doesn't change on re-renders
  private static sessionGreeting: Greeting | null = null;
  private static activeCelebration: CelebrationGreetingCandidate | null = null;

  static resetSessionGreeting(): void {
    this.sessionGreeting = null;
  }

  static setFirstTimeWelcomeGreeting(): Greeting {
    const firstLaunchGreeting: Greeting = {
      id: '12',
      title: 'Welcome to Adi AI',
      subtitle: 'An Advanced Digital Intelligence powered by Artificial Intelligence.'
    };
    this.sessionGreeting = firstLaunchGreeting;
    if (typeof window !== 'undefined') {
      localStorage.setItem(this.FIRST_LAUNCH_KEY, 'true');
    }
    return firstLaunchGreeting;
  }

  private static loadCachedCelebration(todayKey?: string): CelebrationGreetingCandidate | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem(this.CACHED_CELEBRATION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as CelebrationGreetingCandidate;
      if (!parsed?.id || !parsed?.title || !parsed?.subtitle) return null;
      const localToday =
        todayKey ||
        (() => {
          const d = new Date();
          return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        })();
      if (parsed.dateKey && parsed.dateKey !== localToday) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  static cacheCelebrationGreeting(candidate: CelebrationGreetingCandidate | null): void {
    this.activeCelebration = candidate;
    if (typeof window === 'undefined') return;
    try {
      if (!candidate) {
        localStorage.removeItem(this.CACHED_CELEBRATION_KEY);
      } else {
        localStorage.setItem(this.CACHED_CELEBRATION_KEY, JSON.stringify(candidate));
      }
    } catch {}
  }

  /**
   * Builds the celebration greeting formatted for the main hero slot.
   * Always removes literal [ ] brackets and inserts the user's name cleanly.
   */
  static formatCelebrationGreeting(
    candidate: CelebrationGreetingCandidate,
    firstName: string | null = null
  ): Greeting {
    return {
      id: `celebration:${candidate.id}`,
      title: formatTitle(candidate.title, firstName),
      subtitle: stripBrackets(candidate.subtitle),
      isCelebration: true,
      emoji: candidate.emoji,
    };
  }

  /**
   * Called when web-searched / server celebration data arrives during the session.
   * Prioritizes showing today's special occasion greeting in the hero slot while
   * alternating naturally with previous greetings from the manager across visits.
   */
  static applyCelebrationGreeting(
    firstName: string | null,
    candidate: CelebrationGreetingCandidate | null
  ): Greeting | null {
    if (!candidate?.id || !candidate?.title) return null;
    this.cacheCelebrationGreeting(candidate);

    const formatted = this.formatCelebrationGreeting(candidate, firstName);
    const isFirstLaunch = typeof window !== 'undefined' && !localStorage.getItem(this.FIRST_LAUNCH_KEY);
    if (isFirstLaunch) {
      return this.sessionGreeting;
    }

    // If the session is already showing this celebration, just update the name formatting
    if (this.sessionGreeting?.id === formatted.id) {
      this.sessionGreeting = formatted;
      return formatted;
    }

    // Show today's celebration greeting prominently in the hero slot if it wasn't the last shown greeting
    const lastGreetingId = typeof window !== 'undefined' ? localStorage.getItem(this.LAST_GREETING_KEY) : null;
    if (lastGreetingId !== formatted.id) {
      this.sessionGreeting = {
        ...candidate,
        id: formatted.id,
        title: stripBrackets(candidate.title),
        subtitle: stripBrackets(candidate.subtitle),
        isCelebration: true,
      };
      if (typeof window !== 'undefined') {
        localStorage.setItem(this.LAST_GREETING_KEY, formatted.id);
      }
      return formatted;
    }

    // Otherwise keep the previous manager greeting already chosen for this session
    // so both previous greetings and special web-searched greetings rotate smoothly.
    return this.sessionGreeting
      ? {
          ...this.sessionGreeting,
          title: formatTitle(this.sessionGreeting.title, firstName),
        }
      : formatted;
  }

  static getBaseGreetings(firstName: string | null = null): Greeting[] {
    const hour = new Date().getHours();
    let timeGreetingTitle = 'Good Evening, {firstName}';
    if (hour >= 5 && hour < 12) {
      timeGreetingTitle = 'Good Morning, {firstName}';
    } else if (hour >= 12 && hour < 17) {
      timeGreetingTitle = 'Good Afternoon, {firstName}';
    }

    const base = [
      { id: '1', title: 'Hello, {firstName}', subtitle: 'How can I help you?' },
      { id: '2', title: "It's nice to meet you, {firstName}", subtitle: 'How can I help you today?' },
      { id: '3', title: timeGreetingTitle, subtitle: 'How can I assist you today?' },
      { id: '4', title: "It's your time, {firstName}", subtitle: 'Ask whatever you want.' },
      { id: '5', title: 'Where shall we start, {firstName}?', subtitle: "I'm ready whenever you are." },
      { id: '6', title: "It's great to see you again, {firstName}", subtitle: 'What can I help you with?' },
      { id: '7', title: 'Welcome back, {firstName}', subtitle: 'What would you like to work on?' },
      { id: '8', title: 'Hello, {firstName}', subtitle: "Let's create something amazing." },
      { id: '9', title: 'Ready when you are', subtitle: 'Tell me what you need.' },
      { id: '10', title: 'Welcome here, {firstName}', subtitle: "What's on your mind?" },
      { id: '11', title: 'Hello, {firstName}', subtitle: "Let's build something extraordinary." },
      { id: '13', title: 'Your Adi Pro Workspace, {firstName}', subtitle: 'How can I assist you today?' },
      { id: '14', title: 'Good to see you, {firstName}!', subtitle: 'What can I help you with?' },
      { id: '15', title: 'Hi, {firstName}!', subtitle: 'How can I assist you today?' },
      { id: '16', title: 'What brings you here, {firstName}?', subtitle: 'How can I help you today?' },
    ];

    return base.map((g) => ({
      ...g,
      title: formatTitle(g.title, firstName),
    }));
  }

  static getGreeting(firstName: string | null = null): Greeting {
    if (this.sessionGreeting) {
      return {
        ...this.sessionGreeting,
        title: formatTitle(this.sessionGreeting.title, firstName)
      };
    }

    const isFirstLaunch = typeof window !== 'undefined' && !localStorage.getItem(this.FIRST_LAUNCH_KEY);
    if (isFirstLaunch) {
      return this.setFirstTimeWelcomeGreeting();
    }

    const hour = new Date().getHours();
    let timeGreetingTitle = 'Good Evening, {firstName}';
    if (hour >= 5 && hour < 12) {
      timeGreetingTitle = 'Good Morning, {firstName}';
    } else if (hour >= 12 && hour < 17) {
      timeGreetingTitle = 'Good Afternoon, {firstName}';
    }

    const allGreetings: Greeting[] = [
      { id: '1', title: 'Hello, {firstName}', subtitle: 'How can I help you?' },
      { id: '2', title: "It's nice to meet you, {firstName}", subtitle: 'How can I help you today?' },
      { id: '3', title: timeGreetingTitle, subtitle: 'How can I assist you today?' },
      { id: '4', title: "It's your time, {firstName}", subtitle: 'Ask whatever you want.' },
      { id: '5', title: 'Where shall we start, {firstName}?', subtitle: "I'm ready whenever you are." },
      { id: '6', title: "It's great to see you again, {firstName}", subtitle: 'What can I help you with?' },
      { id: '7', title: 'Welcome back, {firstName}', subtitle: 'What would you like to work on?' },
      { id: '8', title: 'Hello, {firstName}', subtitle: "Let's create something amazing." },
      { id: '9', title: 'Ready when you are', subtitle: 'Tell me what you need.' },
      { id: '10', title: 'Welcome here, {firstName}', subtitle: "What's on your mind?" },
      { id: '11', title: 'Hello, {firstName}', subtitle: "Let's build something extraordinary." },
      { id: '13', title: 'Your Adi Pro Workspace, {firstName}', subtitle: 'How can I assist you today?' },
      { id: '14', title: 'Good to see you, {firstName}!', subtitle: 'What can I help you with?' },
      { id: '15', title: 'Hi, {firstName}!', subtitle: 'How can I assist you today?' },
      { id: '16', title: 'What brings you here, {firstName}?', subtitle: 'How can I help you today?' },
    ];

    const cachedCeleb = this.activeCelebration || this.loadCachedCelebration();
    let lastGreetingId: string | null = null;
    if (typeof window !== 'undefined') {
      lastGreetingId = localStorage.getItem(this.LAST_GREETING_KEY);
    }

    // If a celebration greeting for today is cached and wasn't just shown, feature it right in the hero slot
    if (cachedCeleb) {
      const celebId = `celebration:${cachedCeleb.id}`;
      if (lastGreetingId !== celebId) {
        const chosen: Greeting = {
          id: celebId,
          title: stripBrackets(cachedCeleb.title),
          subtitle: stripBrackets(cachedCeleb.subtitle),
          isCelebration: true,
          emoji: cachedCeleb.emoji,
        };
        if (typeof window !== 'undefined') {
          localStorage.setItem(this.LAST_GREETING_KEY, celebId);
        }
        this.sessionGreeting = { ...chosen };
        return { ...chosen, title: formatTitle(chosen.title, firstName) };
      }
      // Include it in the pool too while rotating back to previous greetings
      allGreetings.push({
        id: celebId,
        title: stripBrackets(cachedCeleb.title),
        subtitle: stripBrackets(cachedCeleb.subtitle),
        isCelebration: true,
        emoji: cachedCeleb.emoji,
      });
    }

    // Filter out the last greeting if possible
    let availableGreetings = allGreetings.filter(g => g.id !== lastGreetingId);
    if (availableGreetings.length === 0) {
      availableGreetings = allGreetings;
    }

    const randomIndex = Math.floor(Math.random() * availableGreetings.length);
    const selectedGreeting = availableGreetings[randomIndex];

    if (typeof window !== 'undefined') {
      localStorage.setItem(this.LAST_GREETING_KEY, selectedGreeting.id);
    }

    this.sessionGreeting = { ...selectedGreeting };

    return {
      ...selectedGreeting,
      title: formatTitle(selectedGreeting.title, firstName)
    };
  }
}
