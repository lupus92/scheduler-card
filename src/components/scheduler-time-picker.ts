import { mdiClockOutline, mdiWeatherSunsetDown, mdiWeatherSunsetUp } from '@mdi/js';
import { css, html, LitElement, nothing, TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators';
import { live } from 'lit/directives/live.js';
import { computeTimeOffset } from '../data/time/compute_time_offset';
import { parseTimeString } from '../data/time/parse_time_string';
import { timeToString } from '../data/time/time_to_string';
import { Time, TimeMode } from '../types';
import { addTimeOffset } from '../data/time/add_time_offset';
import { HomeAssistant } from '../lib/types';
import { AmPmFormat, convertTo12Hour, convertTo24Hour, useAmPm } from '../lib/use_am_pm';
import { fireEvent } from '../lib/fire_event';
import { hassLocalize } from '../localize/hassLocalize';
import { roundTime } from '../data/time/round_time';

const MAX_OFFFSET_HOURS = 4;

const limitOffset = <T extends Time | { hours: number; minutes: number }>(time: T): T => {
  const offsetTime = time.hours * 60 + time.minutes;
  if (offsetTime > MAX_OFFFSET_HOURS * 60) time = { ...time, hours: MAX_OFFFSET_HOURS, minutes: 0 };
  else if (offsetTime < -MAX_OFFFSET_HOURS * 60) time = { ...time, hours: -MAX_OFFFSET_HOURS, minutes: 0 };
  return time;
};

// mobile keyboards can produce other dash characters than '-' or put the sign behind the number
const SIGN = '[+\\-‒–—−﹣＋－]';
const INPUT_PATTERN = new RegExp(`^(${SIGN})?\\s*([0-9]+)\\s*(${SIGN})?$`);

const parseInput = (input: string) => {
  const match = input.trim().match(INPUT_PATTERN);
  if (!match || (match[1] && match[3])) return null;
  const sign = match[1] || match[3];
  return { negative: sign ? !['+', '＋'].includes(sign) : undefined, value: Number(match[2]) };
};

@customElement('scheduler-time-picker')
export class SchedulerTimePicker extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;

  private _time?: string;
  private _emitted?: string;
  private _emittedNegative = false;

  set time(value: string) {
    const time = parseTimeString(value);
    this._time = value;
    // a zero offset has no sign of its own: when the parent takes over the emitted value, the sign chosen here applies
    if (value === this._emitted) this.negative = this._emittedNegative;
    else this.negative = time.mode != TimeMode.Fixed && /^[a-z]+-/.test(value);
    this._emitted = undefined;
    this.mode = time.mode;
    this.hours = time.hours;
    this.minutes = time.minutes;
  }

  @state() hours: number = 0;
  @state() minutes: number = 0;
  @state() mode: TimeMode = TimeMode.Fixed;
  @state() negative: boolean = false;

  @property({ type: Boolean }) autoValidate = true;
  @property({ type: Boolean }) public required = true;

  @property({ type: Boolean }) disabled = false;

  @property({ type: String }) label = '';

  @property({ type: Boolean }) useAmPm = false;

  @property({ type: Boolean }) large = false;

  @property({ attribute: false }) stepSize = 10;

  protected render(): TemplateResult {
    const _validateHourInput = (value: any, _nativeValidity: any) => {
      const input = parseInput(value);
      const valid =
        this.mode == TimeMode.Fixed
          ? value.match(/^[1|2]?[0-9]$/) !== null
          : input !== null && input.value <= MAX_OFFFSET_HOURS;

      return {
        valid: valid,
        customError: !valid,
      };
    };

    const _validateMinuteInput = (value: any, _nativeValidity: any) => {
      const input = parseInput(value);
      const valid =
        this.mode == TimeMode.Fixed ? value.match(/^[0-5]?[0-9]$/) !== null : input !== null && input.value <= 59;

      return {
        valid: valid,
        customError: !valid,
      };
    };

    return html`
      <div class="time-input-wrap">
        <div class="input">
          ${this.label ? html`<span class="label">${this.label}</span>` : nothing}
          ${this.large ? nothing : this._renderTimeMode()}
          <div class="hours">
            ${
              this.large
                ? html`
                    <ha-button
                      appearance="plain"
                      @click=${() => this._addTimeOffset({ hours: 1 })}
                      ?disabled=${this.mode != TimeMode.Fixed && this.hours == MAX_OFFFSET_HOURS}
                    >
                      <ha-icon icon="mdi:chevron-up"></ha-icon>
                    </ha-button>
                  `
                : nothing
            }
            <ha-input
              id="hour"
              inputmode="numeric"
              .value=${live(this.formatHours())}
              label=""
              name="hours"
              @change=${this._hoursChanged}
              @focusin=${this._onFocus}
              .required=${this.required}
              .autoValidate=${this.autoValidate}
              maxlength="2"
              max=${this.mode == TimeMode.Fixed ? (this.useAmPm ? 12 : 23) : MAX_OFFFSET_HOURS}
              min=${this.mode != TimeMode.Fixed && !this.large ? -MAX_OFFFSET_HOURS : 0}
              .disabled=${this.disabled}
              .validityTransform=${_validateHourInput}
            >
            </ha-input>
            ${
              this.large
                ? html`
                    <ha-button
                      appearance="plain"
                      @click=${() => this._addTimeOffset({ hours: -1 })}
                      ?disabled=${this.mode != TimeMode.Fixed && this.hours == -MAX_OFFFSET_HOURS}
                    >
                      <ha-icon icon="mdi:chevron-down"></ha-icon>
                    </ha-button>
                  `
                : nothing
            }
          </div>
          <div class="time-separator">:</div>
          <div class="minutes">
            ${
              this.large
                ? html`
                    <ha-button
                      appearance="plain"
                      @click=${() => this._addTimeOffset({ minutes: this.stepSize })}
                      ?disabled=${this.mode != TimeMode.Fixed && this.hours == MAX_OFFFSET_HOURS}
                    >
                      <ha-icon icon="mdi:chevron-up"></ha-icon>
                    </ha-button>
                  `
                : nothing
            }
            <ha-input
              id="min"
              inputmode="numeric"
              .value=${live(this.formatMinutes())}
              label=""
              @change=${this._minutesChanged}
              @focusin=${this._onFocus}
              name="minutes"
              .required=${this.required}
              .autoValidate=${this.autoValidate}
              maxlength="2"
              max="59"
              min="0"
              .disabled=${this.disabled}
              .validityTransform=${_validateMinuteInput}
            >
            </ha-input>
            ${
              this.large
                ? html`
                    <ha-button
                      appearance="plain"
                      @click=${() => this._addTimeOffset({ minutes: -this.stepSize })}
                      ?disabled=${this.mode != TimeMode.Fixed && this.hours == -MAX_OFFFSET_HOURS}
                    >
                      <ha-icon icon="mdi:chevron-down"></ha-icon>
                    </ha-button>
                  `
                : nothing
            }
          </div>
          ${this._renderSuffix()} ${this.large ? this._renderTimeMode() : nothing}
        </div>
      </div>
    `;
  }

  _renderTimeMode() {
    if (!this.hass.states['sun.sun']) return nothing;

    if (this.large) {
      const _toggleTimeMode = () => {
        let newTime = this._convertTimeMode();
        if (newTime.mode != TimeMode.Fixed) newTime = limitOffset(newTime);
        this._emit(newTime, newTime.hours < 0 || newTime.minutes < 0);
      };

      return html`
        <div class="mode">
          ${
            this.hass.states['sun.sun']
              ? html`
                  <ha-button
                    appearance="${this.mode == TimeMode.Fixed ? 'plain' : 'accent'}"
                    variant="${this.mode == TimeMode.Fixed ? 'neutral' : 'brand'}"
                    @click=${_toggleTimeMode}
                  >
                    <ha-icon icon="mdi:theme-light-dark"></ha-icon>
                  </ha-button>
                `
              : nothing
          }
        </div>
      `;
    } else {
      const modeOptions = [TimeMode.Fixed, TimeMode.Sunrise, TimeMode.Sunset];

      const modeOptionLabels = {
        [TimeMode.Fixed]: hassLocalize('ui.components.selectors.selector.types.time', this.hass),
        [TimeMode.Sunrise]: hassLocalize('ui.panel.config.automation.editor.triggers.type.sun.sunrise', this.hass),
        [TimeMode.Sunset]: hassLocalize('ui.panel.config.automation.editor.triggers.type.sun.sunset', this.hass),
      };

      const modeOptionIcons = {
        [TimeMode.Fixed]: 'mdi:clock-outline',
        [TimeMode.Sunrise]: 'mdi:weather-sunset-up',
        [TimeMode.Sunset]: 'mdi:weather-sunset-down',
      };

      const buttonIcons = {
        [TimeMode.Fixed]: mdiClockOutline,
        [TimeMode.Sunrise]: mdiWeatherSunsetUp,
        [TimeMode.Sunset]: mdiWeatherSunsetDown,
      };

      const isDisabled = (mode: TimeMode) => {
        if (mode == TimeMode.Fixed) return false;
        const offsetTime = this._convertTimeMode(mode);
        return Math.abs(offsetTime.hours * 60 + offsetTime.minutes) > MAX_OFFFSET_HOURS * 60;
      };

      const _handleMenuAction = (ev: CustomEvent) => {
        const newMode: TimeMode = ev.detail.item.value;
        if (this.mode == newMode) return;
        const newTime = this._convertTimeMode(newMode);
        this._emit(
          { mode: newMode, hours: newTime.hours, minutes: newTime.minutes },
          newTime.hours < 0 || newTime.minutes < 0
        );
      };

      return html`
        <ha-dropdown
          @wa-select=${_handleMenuAction}
          @wa-after-hide=${(ev: Event) => {
            ((ev.target as HTMLElement).firstElementChild as HTMLElement).blur();
          }}
          ?disabled=${this.disabled}
        >
          <ha-icon-button slot="trigger" .path=${buttonIcons[this.mode]} ?disabled=${this.disabled}> </ha-icon-button>
          ${modeOptions.map(
            (e) => html`
              <ha-dropdown-item
                ?noninteractive=${this.mode == e}
                ?disabled=${isDisabled(e) && this.mode != e}
                value="${e}"
              >
                <ha-icon icon="${modeOptionIcons[e]}"></ha-icon>
                ${modeOptionLabels[e]}
              </ha-dropdown-item>
            `
          )}
        </ha-dropdown>
      `;
    }
  }

  _renderSuffix() {
    if (this.large) {
      const _toggleAmPmClick = () => {
        const value = convertTo12Hour(this.hours).am_pm;
        const hours12 = convertTo12Hour(this.hours).hours;
        this._emit({
          mode: this.mode,
          hours: convertTo24Hour(hours12, value == 'AM' ? AmPmFormat.PM : AmPmFormat.AM),
          minutes: this.minutes,
        });
      };

      const _toggleBeforeAfterClick = () => {
        const negative = !this.negative;
        this._emit(this._signedOffset(this.hours, this.minutes, negative), negative);
      };

      const _toggleSunriseSunsetClick = () => {
        this._emit({
          mode: this.mode == TimeMode.Sunrise ? TimeMode.Sunset : TimeMode.Sunrise,
          hours: this.hours,
          minutes: this.minutes,
        });
      };

      return html`
        <div class="suffix">
          ${
            this.useAmPm && this.mode == TimeMode.Fixed
              ? html`
                  <ha-button appearance="plain" @click=${_toggleAmPmClick}>
                    <span class="large"> ${convertTo12Hour(this.hours).am_pm == AmPmFormat.AM ? 'AM' : 'PM'} </span>
                  </ha-button>
                `
              : nothing
          }
          ${
            this.mode != TimeMode.Fixed
              ? html`
                  <ha-button appearance="plain" size="large" @click=${_toggleBeforeAfterClick}>
                    <span class="large">
                      ${
                        this.negative
                          ? this.hass
                              .localize('ui.panel.config.automation.editor.conditions.type.sun.before')
                              .trim()
                              .toLowerCase()
                          : this.hass
                              .localize('ui.panel.config.automation.editor.conditions.type.sun.after')
                              .trim()
                              .toLowerCase()
                      }
                    </span>
                  </ha-button>
                  <ha-button appearance="plain" @click=${_toggleSunriseSunsetClick}>
                    <ha-icon
                      icon="${this.mode == TimeMode.Sunrise ? 'mdi:weather-sunny' : 'mdi:weather-night'}"
                    ></ha-icon>
                  </ha-button>
                `
              : nothing
          }
        </div>
      `;
    } else {
      if (!this.useAmPm || this.mode != TimeMode.Fixed) return nothing;
      return html`
        <ha-select
          .required=${this.required}
          .value=${convertTo12Hour(this.hours).am_pm == AmPmFormat.AM ? 'AM' : 'PM'}
          .disabled=${this.disabled}
          name="amPm"
          naturalMenuWidth
          fixedMenuPosition
          @selected=${this._amPmChanged}
          @closed=${(ev: Event) => {
            ev.stopPropagation();
          }}
        >
          <ha-dropdown-item value="AM">AM</ha-dropdown-item>
          <ha-dropdown-item value="PM">PM</ha-dropdown-item>
        </ha-select>
      `;
    }
  }

  private _convertTimeMode(newMode?: TimeMode) {
    const tsSunrise = this.hass.states['sun.sun'].attributes['next_rising'];
    const tsSunset = this.hass.states['sun.sun'].attributes['next_setting'];

    if ((newMode && newMode != TimeMode.Fixed) || this.mode == TimeMode.Fixed) {
      const sunriseOffset = computeTimeOffset({ hours: this.hours, minutes: this.minutes }, tsSunrise);
      const sunsetOffset = computeTimeOffset({ hours: this.hours, minutes: this.minutes }, tsSunset);

      const offsetMinsSunrise = sunriseOffset.hours * 60 + sunriseOffset.minutes;
      const offsetMinsSunset = sunsetOffset.hours * 60 + sunsetOffset.minutes;

      const mode = newMode
        ? newMode
        : Math.abs(offsetMinsSunrise) <= Math.abs(offsetMinsSunset)
          ? TimeMode.Sunrise
          : TimeMode.Sunset;
      const offsetTime = mode == TimeMode.Sunrise ? sunriseOffset : sunsetOffset;

      return {
        mode: mode,
        hours: offsetTime.hours,
        minutes: offsetTime.minutes,
      };
    } else {
      let fixedTime = this.mode == TimeMode.Sunrise ? parseTimeString(tsSunrise) : parseTimeString(tsSunset);
      fixedTime = addTimeOffset(fixedTime, { hours: this.hours, minutes: this.minutes });

      return {
        mode: TimeMode.Fixed,
        hours: fixedTime.hours,
        minutes: fixedTime.minutes,
      };
    }
  }

  private _hoursChanged(ev: InputEvent) {
    const input = parseInput((ev.target as HTMLInputElement).value);
    if (!input) {
      this.requestUpdate();
      return;
    }
    if (this.mode != TimeMode.Fixed) {
      // the compact picker shows the sign in the hours field, so a value typed there without sign is positive
      const negative = input.negative ?? (this.large ? this.negative : false);
      this._emit(limitOffset(this._signedOffset(input.value, this.minutes, negative)), negative);
      return;
    }
    if (input.negative !== undefined) {
      this.requestUpdate();
      return;
    }
    let value = input.value;
    if (this.useAmPm) {
      const amPm = convertTo12Hour(this.hours).am_pm;
      value = convertTo24Hour(value, amPm);
    }
    this._emit({ mode: this.mode, hours: value, minutes: this.minutes });
  }

  private _minutesChanged(ev: InputEvent) {
    const input = parseInput((ev.target as HTMLInputElement).value);
    if (!input) {
      this.requestUpdate();
      return;
    }
    if (this.mode != TimeMode.Fixed) {
      const negative = input.negative ?? this.negative;
      this._emit(limitOffset(this._signedOffset(this.hours, input.value, negative)), negative);
      return;
    }
    if (input.negative !== undefined) {
      this.requestUpdate();
      return;
    }
    this._emit({ mode: this.mode, hours: this.hours, minutes: input.value });
  }

  private _amPmChanged(ev: CustomEvent) {
    const value = ev.detail.value;
    const oldValue = convertTo12Hour(this.hours).am_pm;
    if (oldValue == value) return;
    const hours12 = convertTo12Hour(this.hours).hours;
    this._emit({
      mode: this.mode,
      hours: convertTo24Hour(hours12, value == 'AM' ? AmPmFormat.AM : AmPmFormat.PM),
      minutes: this.minutes,
    });
  }

  private _addTimeOffset(offset: { hours?: number; minutes?: number }) {
    let time: Time = { mode: this.mode, hours: this.hours, minutes: this.minutes };

    time = addTimeOffset(time, offset);
    if (offset.minutes) time = roundTime(time, this.stepSize);
    if (this.mode != TimeMode.Fixed) time = limitOffset(time);
    this._emit(time, time.hours || time.minutes ? time.hours < 0 || time.minutes < 0 : this.negative);
  }

  // offset of the current sun mode with the magnitudes given and the sign given
  private _signedOffset(hours: number, minutes: number, negative: boolean): Time {
    const sign = negative ? -1 : 1;
    return {
      mode: this.mode,
      hours: hours ? sign * Math.abs(hours) : 0,
      minutes: minutes ? sign * Math.abs(minutes) : 0,
    };
  }

  // The parent stores the value and passes it back as `time`, possibly limited to the neighbouring timeslots.
  // The sign is taken over only together with the value, and the fields are rendered again in any case, so they
  // never keep a typed value or sign that was not taken over.
  private _emit(value: Time, negative: boolean = this.negative) {
    const emitted = timeToString({ ...value });
    const signed = value.mode != TimeMode.Fixed && negative;
    if (emitted === this._time) {
      // same value as before (only the sign of a zero offset changed): the parent does not pass it back
      this.negative = signed;
      this._emitted = undefined;
    } else {
      this._emitted = emitted;
      this._emittedNegative = signed;
    }
    fireEvent(this, 'value-changed', {
      value,
    });
    this.requestUpdate();
  }

  private _onFocus(ev: FocusEvent) {
    (ev.currentTarget as HTMLInputElement).select();
  }

  private formatHours() {
    const hours = this.useAmPm && this.mode == TimeMode.Fixed ? convertTo12Hour(this.hours).hours : this.hours;
    if (this.large || this.mode == TimeMode.Fixed) return Math.abs(hours).toFixed();
    return (this.negative ? '-' : '+') + Math.abs(hours).toFixed();
  }

  private formatMinutes() {
    return Math.abs(this.minutes).toString().padStart(2, '0');
  }

  static styles = css`
    :host {
      display: flex;
      flex-direction: row;
      flex-wrap: wrap;
      column-gap: 4px;
      align-items: center;
    }
    .time-input-wrap {
      display: flex;
      border-radius: var(--mdc-shape-small, 4px) var(--mdc-shape-small, 4px) 0 0;
      overflow: hidden;
      position: relative;
      direction: ltr;
    }
    :host([large]) .time-input-wrap {
      width: 100%;
    }
    div.input {
      display: flex;
    }
    :host([large]) div.input {
      width: 100%;
    }
    div.hours,
    div.minutes {
      display: flex;
      flex-direction: column;
      width: min-content;
    }
    div.hours ha-icon,
    div.minutes ha-icon {
      --mdc-icon-size: 42px;
    }
    .time-separator {
      background-color: var(--ha-color-form-background);
      color: var(--ha-color-text-secondary);
      border-bottom: 1px solid var(--ha-color-border-neutral-loud);
      box-sizing: border-box;
      height: 56px;
      width: 9px;
      display: flex;
      align-items: center;
      align-self: center;
      justify-content: center;
      font-size: 16px;
      font-weight: 600;
    }
    :host([disabled]) .time-separator {
      background-color: var(--ha-color-form-background-disabled);
      opacity: 0.5;
    }
    :host([large]) .time-separator {
      background: none;
      border: none;
      font-size: 36px;
    }
    ha-input {
      width: 40px;
      --mdc-shape-small: 0;
      --text-field-appearance: none;
      --text-field-padding-top: 0;
      --text-field-padding-bottom: 0;
      --text-field-padding-start: 4px;
      --text-field-padding-end: 4px;
      --text-field-suffix-padding-left: 2px;
      --text-field-suffix-padding-right: 0;
      --ha-input-text-align: center;
      --ha-input-padding-top: 0px;
      --ha-input-padding-bottom: 0px;
    }
    ha-input::part(wa-input) {
      text-align: center;
    }
    ha-input::part(wa-hint) {
      height: 0;
      min-height: 0;
    }
    ha-input::part(wa-base) {
      padding: var(--ha-space-1);
    }
    ha-input#hour::part(wa-base) {
      border-top-right-radius: 0px;
    }
    ha-input#min::part(wa-base) {
      border-top-left-radius: 0px;
    }
    :host([large]) ha-input#hour::part(wa-base),
    :host([large]) ha-input#min::part(wa-base) {
      border-top-right-radius: var(--ha-border-radius-sm);
      border-top-left-radius: var(--ha-border-radius-sm);
    }
    :host([large]) ha-input {
      width: 75px;
      --wa-form-control-value-font-size: 42px;
    }
    div.suffix {
      display: flex;
      flex-direction: row;
      flex-grow: 1;
      align-items: center;
      flex-wrap: wrap;
      align-content: center;
    }
    div.mode {
      display: flex;
      align-items: center;
    }
    :host([large]) div.suffix ha-icon,
    :host([large]) div.mode ha-icon {
      --mdc-icon-size: 32px;
    }
    ha-select {
      --mdc-shape-small: 0;
      width: 90px;
    }
    .label {
      display: flex;
      justify-content: center;
      align-self: center;
      white-space: nowrap;
    }
    ha-dropdown-menu {
      display: flex;
      align-items: flex-end;
      margin-right: 4px;
      padding-bottom: 4px;
    }
    ha-dropdown-menu ha-icon-button {
      color: var(--secondary-text-color);
    }
    ha-dropdown-item[disabled] ha-icon {
      color: var(--disabled-text-color);
    }
    ha-dropdown-item[noninteractive] {
      background-color: rgba(var(--rgb-primary-color), 0.12);
      color: var(--sidebar-selected-text-color);
    }
    ha-dropdown-item[noninteractive] ha-icon {
      color: var(--sidebar-selected-text-color);
    }
    ha-button {
      --ha-button-border-radius: 8px;
      --button-color-fill-loud-hover: var(--ha-color-primary-50);
    }
    ha-button span.large {
      font-size: 16px;
      text-transform: uppercase;
    }
    @media all and (max-width: 450px), all and (max-height: 500px) {
      ha-button {
        --wa-form-control-padding-inline: 10px;
      }
    }
  `;
}
