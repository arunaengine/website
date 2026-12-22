// The icon of each kind of trigger, condition and step, shared by the cards, the parts and the forms.
import type { Component } from 'vue'
import type { AutomationStage, CheckKind, TriggerKind } from '@/lib/api/automations'
import { AppWindow, Bell, CalendarClock, CalendarDays, ClipboardCheck, Clock, Copy, FileCheck, FileJson2, Flag, GitBranch, Hand, Layers, Repeat, Upload } from '@lucide/vue'

export const TRIGGER_ICONS: Record<TriggerKind, Component> = {
  manual: Hand,
  data_uploaded: Upload,
  applet_submission: AppWindow,
  run_finished: Flag,
  schedule: CalendarClock,
}

export const CONDITION_ICONS: Record<CheckKind, Component> = {
  time_of_day: Clock,
  weekdays: CalendarDays,
  starts: Repeat,
  one_at_a_time: Layers,
  file: FileCheck,
}

export const STEP_ICONS: Record<AutomationStage['kind'], Component> = {
  run: GitBranch,
  approval: ClipboardCheck,
  copy: Copy,
  dataset: FileJson2,
  notify: Bell,
}
