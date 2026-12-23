import { mdiArrowLeft, mdiClose, mdiCogOutline } from '@mdi/js';
import { LitElement, PropertyValues, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators';
import { Action, CardConfig, EditorMode, Schedule, ScheduleEntry, Timeslot } from '../types';
import { EditorDialogStyles } from '../card.styles';
import { localize } from '../localize/localize';
import { HomeAssistant } from '../lib/types';
import { validateSchedule } from '../data/schedule/validate_schedule';
import { GenericDialogParams } from './generic-dialog';
import { saveSchedule } from '../data/store/save_schedule';
import { handleWebsocketError } from '../data/store/handle_websocket_error';
import { deleteSchedule } from '../data/store/delete_schedule';
import { fireEvent } from '../lib/fire_event';
import { updateSchedule } from '../data/store/update_schedule';
import { fetchScheduleItem } from '../data/store/fetch_item';
import { deepCompare } from '../lib/deep_compare';
import { parseTimeBar } from '../data/time/parse_time_bar';
import { hassLocalize } from '../localize/hassLocalize';
import { convertSchemeToSingle } from '../data/schedule/convert_scheme_to_single';
import { isDefined } from '../lib/is_defined';

import './scheduler-main-panel';
import './scheduler-options-panel';
import './generic-dialog';
import { defaultSingleTimerConfig, defaultTimeSchemeConfig } from '../const';

export type SchedulerDialogParams = {
  schedule: Schedule;
  cardConfig: CardConfig;
  editItem?: string;
};

type HistoryStep = { entries: ScheduleEntry[]; selectedSlot: number | null };

const HISTORY_LIMIT = 50;

// deep copy of plain data that keeps keys with an undefined value
const clone = <T>(value: T): T =>
  Array.isArray(value)
    ? <T>value.map(clone)
    : value && typeof value === 'object'
      ? <T>Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]))
      : value;

// the undo history covers the timeslots (times, actions, weekdays), the conditions belong to the options and are left out
const timeslotData = (entries: ScheduleEntry[]): ScheduleEntry[] =>
  entries.map((entry) => ({
    ...clone(entry),
    slots: entry.slots.map(
      (slot) => <Timeslot>clone(Object.fromEntries(Object.entries(slot).filter(([key]) => key != 'conditions')))
    ),
  }));

// keys with an undefined value (e.g. stop of a checkpoint) count as missing
const sameTimeslots = (a: ScheduleEntry[], b: ScheduleEntry[]) =>
  deepCompare(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));

const FIELD_EDIT_MERGE_MS = 1000;

// returns entry/slot/action/field if the only difference is the value of one setting of one action
const editedField = (a: ScheduleEntry[], b: ScheduleEntry[]): string | undefined => {
  const [x, y]: ScheduleEntry[][] = JSON.parse(JSON.stringify([a, b]));
  if (x.length != y.length) return undefined;
  const edits: string[] = [];
  for (let e = 0; e < x.length; e++) {
    if (x[e].slots.length != y[e].slots.length || !deepCompare(x[e].weekdays, y[e].weekdays)) return undefined;
    for (let s = 0; s < x[e].slots.length; s++) {
      const [slotA, slotB]: Record<string, any>[] = [x[e].slots[s], y[e].slots[s]];
      for (const key of new Set([...Object.keys(slotA), ...Object.keys(slotB)])) {
        if (deepCompare(slotA[key], slotB[key])) continue;
        if (!['actions', 'else_actions'].includes(key) || slotA[key]?.length != 1 || slotB[key]?.length != 1)
          return undefined;
        const [actionA, actionB]: Action[] = [slotA[key][0], slotB[key][0]];
        if (actionA.service != actionB.service || !deepCompare(actionA.target, actionB.target)) return undefined;
        const dataA = actionA.service_data || {};
        const dataB = actionB.service_data || {};
        const fields = [...new Set([...Object.keys(dataA), ...Object.keys(dataB)])].filter(
          (field) => !deepCompare(dataA[field], dataB[field])
        );
        if (fields.length != 1) return undefined;
        edits.push(`${e}/${s}/${key}/${fields[0]}`);
      }
    }
  }
  return edits.length == 1 ? edits[0] : undefined;
};

@customElement('dialog-scheduler-editor')
export class DialogSchedulerEditor extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;

  @state() private _params?: SchedulerDialogParams;

  @property({ type: Boolean, reflect: true }) public large = false;

  @state() schedule!: Schedule;
  @state() selectedEntry: number | null = 0;
  @state() selectedSlot: number | null = null;

  @state() _panel: 'main' | 'options' = 'main';

  @state() private _undoStack: HistoryStep[] = [];
  @state() private _redoStack: HistoryStep[] = [];
  private _historyBase?: HistoryStep;
  private _historyGrouping = false;
  private _historyGroupTimer?: number;
  private _lastFieldEdit?: { field: string; time: number };
  private _keyListener = (ev: KeyboardEvent) => this._handleKeyDown(ev);

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener('keydown', this._keyListener);
  }

  disconnectedCallback() {
    window.removeEventListener('keydown', this._keyListener);
    super.disconnectedCallback();
  }

  @state() _viewMode: EditorMode = EditorMode.Single;
  set viewMode(mode: EditorMode) {
    this._viewMode = mode;

    if (mode == EditorMode.Single) {
      const slotIdx = this.schedule.entries[this.selectedEntry!].slots.findIndex((e) => e.actions.length);
      this.selectedSlot = slotIdx >= 0 ? slotIdx : 1;
    }
  }

  shouldUpdate(changedProps: PropertyValues) {
    if (changedProps.size == 1 && changedProps.has('hass') && isDefined(this.hass)) return false;
    return true;
  }

  public async showDialog(params: any): Promise<void> {
    this._params = params;
    this.schedule = params.schedule;
    this._panel = 'main';
    this.large = false;

    const isTimeSchemeType =
      this.schedule.entries[this.selectedEntry!].slots.filter((e) => e.actions.length && isDefined(e.stop)).length >
        0 ||
      this.schedule.entries[this.selectedEntry!].slots.filter((e) => e.actions.length).length > 1 ||
      this.schedule.entries[this.selectedEntry!].slots.length > 3;

    const slotIdx = this.schedule.entries[this.selectedEntry!].slots.findIndex((e) => e.actions.length);
    this.selectedSlot = slotIdx >= 0 ? slotIdx : null;

    this.viewMode = isTimeSchemeType ? EditorMode.Scheme : this._params?.cardConfig.default_editor || EditorMode.Single;
    this._resetHistory();

    await this.updateComplete;
  }

  public async closeDialog() {
    this._params = undefined;
  }

  protected willUpdate(): void {
    (this.hass as any).loadBackendTranslation('config');
  }

  render() {
    if (!this._params) return html``;
    return html`
      <ha-dialog open @closed=${this.closeDialog} width="${this.large ? 'full' : 'medium'}" prevent-scrim-close>
        <ha-dialog-header slot="header">
          ${
            this._panel == 'main'
              ? html`
                  <ha-icon-button
                    slot="navigationIcon"
                    data-dialog="close"
                    .label=${hassLocalize('ui.dialogs.more_info_control.dismiss', this.hass)}
                    .path=${mdiClose}
                  ></ha-icon-button>
                  <ha-icon-button
                    slot="actionItems"
                    .label=""
                    .path=${mdiCogOutline}
                    @click=${() => {
                      this._panel = 'options';
                    }}
                  ></ha-icon-button>
                `
              : html`
                  <ha-icon-button
                    slot="navigationIcon"
                    .label=${hassLocalize('ui.dialogs.more_info_control.dismiss', this.hass)}
                    .path=${mdiArrowLeft}
                    @click=${() => {
                      this._panel = 'main';
                    }}
                  ></ha-icon-button>
                `
          }
          <div slot="title" @click=${() => (this.large = !this.large)}>
            ${
              this._params.editItem
                ? this.schedule.name
                  ? this.schedule?.name
                  : localize('ui.panel.common.default_name', this.hass, '{id}', this._params.editItem)
                : localize('ui.panel.common.new_schedule', this.hass)
            }
          </div>
        </ha-dialog-header>

        <div class="content">
          ${
            this._panel == 'main'
              ? html`
                  <scheduler-main-panel
                    .hass=${this.hass}
                    .config=${this._params.cardConfig}
                    .schedule=${this.schedule}
                    .large=${this.large}
                    @change=${this._updateSchedule}
                    @setViewMode=${this._setViewMode}
                    .viewMode=${this._viewMode}
                    .selectedSlot=${this.selectedSlot}
                    .canUndo=${this._undoStack.length > 0}
                    .canRedo=${this._redoStack.length > 0}
                    @history=${(ev: CustomEvent) => (ev.detail == 'redo' ? this._redo() : this._undo())}
                    @history-group=${this._historyGroup}
                  >
                  </scheduler-main-panel>
                `
              : html`
                  <scheduler-options-panel
                    .hass=${this.hass}
                    .config=${this._params.cardConfig}
                    .schedule=${this.schedule}
                    @change=${this._updateSchedule}
                  >
                  </scheduler-options-panel>
                `
          }
        </div>

        <div class="buttons" slot="footer">
          <ha-button
            appearance="plain"
            @click=${this._handleDeleteClick}
            variant="danger"
            ?disabled=${!this.schedule.entity_id}
          >
            ${hassLocalize('ui.common.delete', this.hass)}
          </ha-button>
          ${
            this.schedule.entity_id
              ? html`
                  <ha-button appearance="plain" @click=${this._handleDuplicateClick}>
                    ${localize('ui.panel.common.duplicate', this.hass)}
                  </ha-button>
                `
              : nothing
          }
          <ha-button appearance="plain" @click=${this._handleSaveClick}>
            ${hassLocalize('ui.common.save', this.hass)}
          </ha-button>
        </div>
      </ha-dialog>
    `;
  }

  _updateSchedule(ev: CustomEvent) {
    if (!ev.detail) return; // native change events of inputs bubble up to here
    const changedProps = Object.keys(ev.detail);
    if (changedProps.includes('schedule')) {
      const schedule = ev.detail.schedule;
      this.schedule = schedule;
    }
    if (changedProps.includes('selectedSlot')) {
      this.selectedSlot = ev.detail.selectedSlot;
    }
    this._recordHistory();
  }

  private _resetHistory() {
    clearTimeout(this._historyGroupTimer);
    this._undoStack = [];
    this._redoStack = [];
    this._historyGrouping = false;
    this._lastFieldEdit = undefined;
    this._historyBase = { entries: timeslotData(this.schedule.entries), selectedSlot: this.selectedSlot };
  }

  // stores the last recorded state as undo step if the timeslots have changed since then
  private _recordHistory() {
    if (!this._historyBase || this._historyGrouping) return;
    const entries = timeslotData(this.schedule.entries);
    if (sameTimeslots(entries, this._historyBase.entries)) {
      this._historyBase = { ...this._historyBase, selectedSlot: this.selectedSlot };
      return;
    }
    // number and text fields of an action send every keystroke, quick edits of the same field form one step
    const field = editedField(this._historyBase.entries, entries);
    const now = Date.now();
    const last = this._lastFieldEdit;
    const merge =
      field !== undefined &&
      last?.field == field &&
      now - last.time < FIELD_EDIT_MERGE_MS &&
      this._undoStack.length > 0;
    if (!merge) this._undoStack = [...this._undoStack, this._historyBase].slice(-HISTORY_LIMIT);
    this._redoStack = [];
    this._lastFieldEdit = field !== undefined ? { field: field, time: now } : undefined;
    this._historyBase = { entries: entries, selectedSlot: this.selectedSlot };
  }

  // a drag of the timeslot editor sends many updates, they are recorded as a single step when it ends
  private _historyGroup(ev: CustomEvent) {
    clearTimeout(this._historyGroupTimer);
    if (ev.detail.active) {
      this._historyGrouping = true;
      return;
    }
    // the last update of the drag reaches the dialog only after the next render of the main panel
    this._historyGroupTimer = window.setTimeout(() => {
      this._historyGrouping = false;
      this._recordHistory();
    });
  }

  private _undo() {
    if (this._historyGrouping) return;
    this._recordHistory();
    if (!this._undoStack.length) return;
    const step = this._undoStack[this._undoStack.length - 1];
    this._undoStack = this._undoStack.slice(0, -1);
    this._redoStack = [...this._redoStack, this._historyBase!];
    this._restoreHistory(step);
  }

  private _redo() {
    if (this._historyGrouping) return;
    this._recordHistory();
    if (!this._redoStack.length) return;
    const step = this._redoStack[this._redoStack.length - 1];
    this._redoStack = this._redoStack.slice(0, -1);
    this._undoStack = [...this._undoStack, this._historyBase!].slice(-HISTORY_LIMIT);
    this._restoreHistory(step);
  }

  private _restoreHistory(step: HistoryStep) {
    // conditions are not part of the history, all timeslots share the current ones
    const conditions = this.schedule.entries[0]?.slots[0]?.conditions;
    const entries: ScheduleEntry[] = timeslotData(step.entries).map((entry) => ({
      ...entry,
      slots: entry.slots.map((slot) => (conditions ? <Timeslot>{ ...slot, conditions: clone(conditions) } : slot)),
    }));
    // the main panel keeps its own selected entry, the selection has to fit each of them
    const slotCount = Math.min(...entries.map((entry) => entry.slots.length));
    const selectedSlot = step.selectedSlot === null ? null : Math.max(0, Math.min(step.selectedSlot, slotCount - 1));
    this.schedule = { ...this.schedule, entries: entries };
    this.selectedSlot = selectedSlot;
    this._lastFieldEdit = undefined;
    this._historyBase = { entries: timeslotData(entries), selectedSlot: selectedSlot };
  }

  private _handleKeyDown(ev: KeyboardEvent) {
    if (!this._params || this._panel != 'main' || !(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const key = ev.key.toLowerCase();
    if (key != 'z' && key != 'y') return;
    // the buttons of the editor drop their focus after a click, so keys pressed without any focus count as well;
    // a key pressed in another dialog (e.g. the action selection) is left alone
    const path = ev.composedPath();
    if (!path.includes(this) && ![document.body, document.documentElement].includes(path[0] as HTMLElement)) return;
    // text fields keep their own undo
    const inTextField = path.some(
      (el) =>
        el instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)
    );
    if (inTextField) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (key == 'y' || ev.shiftKey) this._redo();
    else this._undo();
  }

  private async _handleSaveClick(ev: Event) {
    const error = validateSchedule(this.schedule, this.hass, this._params!.cardConfig.customize);
    if (error) {
      await new Promise<boolean>((resolve) => {
        const params: GenericDialogParams = {
          cancel: () => resolve(false),
          confirm: () => resolve(true),
          title: hassLocalize('state_badge.default.error', this.hass),
          description: localize(`ui.panel.editor.validation_errors.${error}`, this.hass),
          primaryButtonLabel: hassLocalize('ui.common.ok', this.hass),
        };

        fireEvent(ev.target as HTMLElement, 'show-dialog', {
          dialogTag: 'scheduler-generic-dialog',
          dialogImport: () => import('./generic-dialog'),
          dialogParams: params,
        });
      });
    } else if (this.schedule.schedule_id) {
      const oldSchedule = parseTimeBar(await fetchScheduleItem(this.hass, this.schedule.schedule_id!), this.hass);
      //do not save if there are no changes made
      if (deepCompare(this.schedule, oldSchedule)) {
        this.closeDialog();
        return;
      }

      if (!oldSchedule.enabled) {
        const result = await new Promise((resolve) => {
          const params: GenericDialogParams = {
            title: localize('ui.dialog.enable_schedule.title', this.hass),
            description: localize('ui.dialog.enable_schedule.description', this.hass),
            primaryButtonLabel: hassLocalize('ui.common.yes', this.hass),
            secondaryButtonLabel: hassLocalize('ui.common.no', this.hass),
            cancel: () => {
              resolve(false);
            },
            confirm: () => {
              resolve(true);
            },
          };
          fireEvent(ev.target as HTMLElement, 'show-dialog', {
            dialogTag: 'scheduler-generic-dialog',
            dialogImport: () => import('./generic-dialog'),
            dialogParams: params,
          });
        });
        if (result) this.hass!.callService('switch', 'turn_on', { entity_id: oldSchedule.entity_id });
      }

      updateSchedule(this.hass, this.schedule as Schedule & { schedule_id: string })
        .catch((e) => handleWebsocketError(e, this, this.hass))
        .then(() => {
          this.closeDialog();
        });
    } else {
      saveSchedule(this.hass, this.schedule)
        .catch((e) => handleWebsocketError(e, this, this.hass))
        .then(() => {
          this.closeDialog();
        });
    }
  }

  // turns the open editor into an unsaved copy, nothing is stored until the user saves it
  private _handleDuplicateClick() {
    const { schedule_id, entity_id, name, ...schedule } = this.schedule;
    this.schedule = <Schedule>{
      ...schedule,
      name: name ? `${name} (${localize('ui.panel.common.copy', this.hass)})` : name,
    };
    this._params = { ...this._params!, schedule: this.schedule, editItem: undefined };
    this._panel = 'main';
  }

  private async _handleDeleteClick(ev: Event) {
    await new Promise<boolean>((resolve) => {
      const params: GenericDialogParams = {
        cancel: () => resolve(false),
        confirm: () => resolve(true),
        title: localize('ui.dialog.confirm_delete.title', this.hass),
        description: localize('ui.dialog.confirm_delete.description', this.hass),
        primaryButtonLabel: hassLocalize('ui.common.ok', this.hass),
        secondaryButtonLabel: hassLocalize('ui.common.cancel', this.hass),
      };

      fireEvent(ev.target as HTMLElement, 'show-dialog', {
        dialogTag: 'scheduler-generic-dialog',
        dialogImport: () => import('./generic-dialog'),
        dialogParams: params,
      });
    }).then((res) => {
      if (!res) return;
      deleteSchedule(this.hass, this._params!.editItem!)
        .catch((e) => handleWebsocketError(e, this, this.hass))
        .then(() => {
          this.closeDialog();
        });
    });
  }

  _setViewMode(ev: CustomEvent) {
    const viewMode: EditorMode = ev.detail;
    const multipleActionsDefined =
      this.schedule.entries[this.selectedEntry!].slots.filter((e) => e.actions.length).length > 1;

    if (viewMode == EditorMode.Scheme) {
      this.viewMode = viewMode;
      const isDefaultSchedule = deepCompare([...this.schedule.entries], [...defaultSingleTimerConfig.entries]);
      if (isDefaultSchedule) {
        this.schedule = { ...this.schedule, entries: [...defaultTimeSchemeConfig.entries] };
      } else {
        // Convert any checkpoint slots (stop === undefined, used by single-timer mode) to
        // duration slots so they display correctly in the scheme editor, which no longer
        // has a checkbox to toggle checkpoint mode.
        const hasCheckpoints = this.schedule.entries.some((e) => e.slots.some((s) => s.stop === undefined));
        if (hasCheckpoints) {
          this.schedule = {
            ...this.schedule,
            entries: this.schedule.entries.map((entry) => ({
              ...entry,
              slots: entry.slots.map((slot, idx, arr) => {
                if (slot.stop !== undefined) return slot;
                // Use next slot's start as stop; fall back to '00:00:00' which,
                // when used as a stop time, is treated as the end of the 24-hour day.
                const nextSlot = arr[idx + 1];
                return { ...slot, stop: nextSlot ? nextSlot.start : '00:00:00' };
              }),
            })),
          };
        }
      }
      // the conversion between the view modes is not undoable, earlier steps would not fit the new mode
      this._resetHistory();
      return;
    } else if (viewMode == EditorMode.Single && !multipleActionsDefined) {
      const isDefaultSchedule = deepCompare([...this.schedule.entries], [...defaultTimeSchemeConfig.entries]);
      if (isDefaultSchedule) {
        this.schedule = { ...this.schedule, entries: [...defaultSingleTimerConfig.entries] };
      } else {
        const schedule = {
          ...this.schedule,
          entries: this.schedule.entries.map((e) => {
            let idx = e.slots.findIndex((e) => e.actions.length);
            if (idx < 0) idx = Math.floor(e.slots.length / 2);
            return <ScheduleEntry>{
              ...e,
              slots: e.slots.map((e, i) => (i == idx ? { ...e, stop: undefined } : null)).filter(isDefined),
            };
          }),
        };
        this.schedule = parseTimeBar(schedule, this.hass);
      }
      this.viewMode = viewMode;
      this._resetHistory();
      return;
    }

    new Promise<boolean>((resolve) => {
      const params: GenericDialogParams = {
        title: localize('ui.dialog.confirm_migrate.title', this.hass),
        description: localize('ui.dialog.confirm_migrate.description', this.hass),
        primaryButtonLabel: this.hass.localize('ui.common.yes'),
        secondaryButtonLabel: this.hass.localize('ui.common.no'),
        cancel: () => {
          resolve(false);
        },
        confirm: () => {
          resolve(true);
        },
      };

      fireEvent(ev.target as HTMLElement, 'show-dialog', {
        dialogTag: 'scheduler-generic-dialog',
        dialogImport: () => import('./generic-dialog'),
        dialogParams: params,
      });
    }).then((res: boolean) => {
      if (!res) return;
      this.schedule = convertSchemeToSingle(this.schedule);
      this.viewMode = viewMode;
      this._resetHistory();
    });
  }

  static styles = EditorDialogStyles;
}
