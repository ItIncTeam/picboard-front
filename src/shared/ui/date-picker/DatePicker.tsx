'use client'

import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from '@radix-ui/react-icons'
import clsx from 'clsx'
import type { ComponentPropsWithoutRef } from 'react'
import { useId, useMemo, useState } from 'react'

import { useI18n } from '@/shared/lib/i18n'
import type { Dictionary } from '@/shared/lib/i18n/dictionaries'

import s from './date-picker.module.css'

type DatePickerMode = 'single' | 'range'
type DatePickerState = 'default' | 'hover' | 'focus' | 'error' | 'disabled'
type DatePickerDayState = 'default' | 'selected' | 'hover' | 'active' | 'focus'
type DatePickerRangeState = 'none' | 'start' | 'middle' | 'end'

type DateRangeValue = {
  from: Date | null
  to: Date | null
}

type DatePickerDayOverride = {
  date: Date
  state?: DatePickerDayState
  range?: DatePickerRangeState
}

type Props = {
  label?: string
  mode?: DatePickerMode
  state?: DatePickerState
  value?: Date | DateRangeValue | null
  defaultValue?: Date | DateRangeValue | null
  defaultOpen?: boolean
  disabled?: boolean
  editable?: boolean
  errorMessage?: string
  today?: Date
  dayOverrides?: DatePickerDayOverride[]
  onValueChange?: (value: Date | DateRangeValue | null) => void
  onBlur?: () => void
} & Omit<ComponentPropsWithoutRef<'div'>, 'defaultValue' | 'onBlur' | 'onChange'>

type CalendarDay = {
  date: Date
  dayOfMonth: number
  isCurrentMonth: boolean
  isToday: boolean
  isWeekend: boolean
}

const defaultSingleDate = new Date(2023, 10, 11)

const defaultRangeValue: DateRangeValue = {
  from: new Date(2023, 9, 28),
  to: new Date(2023, 10, 10),
}

/**
 * Используй как контролируемое поле формы с `value` и `onValueChange`.
 *
 * В одиночном режиме возвращает `Date`. В режиме диапазона возвращает
 * `{ from: Date | null; to: Date | null }`.
 * Преобразуй выбранные даты в ISO-строки перед отправкой на API.
 *
 * `state`, `today` и `dayOverrides` используются в основном для визуальных
 * состояний, Storybook и дизайн-ревью.
 */

export const DatePicker = ({
  label,
  mode = 'single',
  state = 'default',
  value,
  defaultValue,
  defaultOpen = false,
  disabled = false,
  editable = false,
  errorMessage,
  today = new Date(),
  dayOverrides = [],
  onBlur,
  onValueChange,
  className,
  id,
  ...rest
}: Props) => {
  const { language, t } = useI18n()
  const generatedId = useId()
  const triggerId = `${id ?? generatedId}-trigger`
  const labelId = `${triggerId}-label`
  const errorId = `${triggerId}-error`
  const isEditable = editable && mode === 'single'
  const isDisabled = disabled || state === 'disabled'
  const isError = Boolean(errorMessage) || state === 'error'
  const [isOpen, setIsOpen] = useState(defaultOpen)
  const fallbackValue = mode === 'range' ? defaultRangeValue : defaultSingleDate
  const [uncontrolledValue, setUncontrolledValue] = useState<Date | DateRangeValue | null>(
    defaultValue === undefined ? fallbackValue : defaultValue,
  )
  const selectedValue = value === undefined ? uncontrolledValue : value
  const monthDate = getMonthDate(selectedValue, today)
  const [visibleMonth, setVisibleMonth] = useState(monthDate)
  const [typedValue, setTypedValue] = useState('')

  const calendarDays = useMemo(() => getCalendarDays(visibleMonth, today), [today, visibleMonth])
  const displayValue = getDisplayValue(selectedValue, mode)
  const inputValue =
    selectedValue instanceof Date && Number.isNaN(selectedValue.getTime())
      ? typedValue
      : displayValue.replaceAll('/', '.')
  const resolvedLabel =
    label ?? (mode === 'range' ? t.ui.datePicker.dateRange : t.ui.datePicker.date)
  const resolvedErrorMessage =
    errorMessage ?? (state === 'error' ? getDefaultErrorMessage(mode, t) : '')
  const inputClassName = clsx(
    s.datePicker__input,
    state === 'hover' && s.datePicker__input_hover,
    state === 'focus' && s.datePicker__input_focus,
    isError && s.datePicker__input_error,
    isDisabled && s.datePicker__input_disabled,
  )
  const visibleYear = visibleMonth.getFullYear()
  const visibleMonthIndex = visibleMonth.getMonth()
  const currentYear = today.getFullYear()
  const yearOptions = Array.from({ length: 121 }, (_, index) => currentYear - index)
  if (!yearOptions.includes(visibleYear)) yearOptions.unshift(visibleYear)

  const handlePreviousMonth = (): void => {
    setVisibleMonth((currentMonth) => addMonths(currentMonth, -1))
  }

  const handleNextMonth = (): void => {
    setVisibleMonth((currentMonth) => addMonths(currentMonth, 1))
  }

  const handleToggleCalendar = (): void => {
    if (!isOpen) {
      setVisibleMonth(getMonthDate(selectedValue, today))
    }

    setIsOpen(!isOpen)
  }

  const handleSelectDay = (date: Date): void => {
    commitValue(getNextValue(date, selectedValue, mode))
    if (isEditable) setIsOpen(false)
  }

  const commitValue = (nextValue: Date | DateRangeValue | null): void => {
    if (value === undefined) {
      setUncontrolledValue(nextValue)
    }

    onValueChange?.(nextValue)
  }

  return (
    <div className={clsx(s.datePicker, className)} id={id} {...rest}>
      <label
        className={clsx(s.datePicker__label, isDisabled && s.datePicker__label_disabled)}
        htmlFor={isEditable ? `${triggerId}-input` : triggerId}
        id={labelId}
      >
        {resolvedLabel}
      </label>
      {isEditable ? (
        <div className={clsx(inputClassName, s.datePicker__editable)}>
          <input
            aria-describedby={resolvedErrorMessage ? errorId : undefined}
            aria-invalid={isError || undefined}
            className={s.datePicker__text}
            disabled={isDisabled}
            id={`${triggerId}-input`}
            onBlur={onBlur}
            onChange={(event) => {
              const text = event.target.value
              setTypedValue(text)
              const date = text.trim() ? parseTypedDate(text.trim()) : null
              if (date && !Number.isNaN(date.getTime())) setVisibleMonth(getMonthDate(date, today))
              commitValue(date)
            }}
            placeholder={t.ui.datePicker.dateFormat}
            type="text"
            value={inputValue}
          />
          <button
            aria-expanded={isOpen && !isDisabled}
            aria-label={t.ui.datePicker.calendar}
            className={s.datePicker__toggle}
            disabled={isDisabled}
            id={triggerId}
            onClick={handleToggleCalendar}
            type="button"
          >
            <CalendarIcon className={s.datePicker__inputIcon} />
          </button>
        </div>
      ) : (
        <button
          aria-labelledby={labelId}
          className={inputClassName}
          disabled={isDisabled}
          id={triggerId}
          onBlur={onBlur}
          type="button"
          onClick={handleToggleCalendar}
        >
          <span>{displayValue}</span>
          <CalendarIcon className={s.datePicker__inputIcon} />
        </button>
      )}

      {resolvedErrorMessage && (
        <span className={s.datePicker__errorMessage} id={errorId}>
          {resolvedErrorMessage}
        </span>
      )}

      {isOpen && !isDisabled && (
        <div className={s.datePicker__popup}>
          <div className={s.datePicker__header}>
            {isEditable ? (
              <div className={s.datePicker__period}>
                <select
                  aria-label={t.ui.datePicker.month}
                  onChange={(event) =>
                    setVisibleMonth(makeDate(visibleYear, Number(event.target.value), 1))
                  }
                  value={visibleMonthIndex}
                >
                  {Array.from({ length: 12 }, (_, month) => (
                    <option key={month} value={month}>
                      {new Intl.DateTimeFormat(language, { month: 'long' }).format(
                        new Date(2000, month, 1),
                      )}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t.ui.datePicker.year}
                  onChange={(event) =>
                    setVisibleMonth(makeDate(Number(event.target.value), visibleMonthIndex, 1))
                  }
                  value={visibleYear}
                >
                  {yearOptions.map((year) => (
                    <option key={year} value={year}>
                      {year}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <span className={s.datePicker__monthTitle}>
                {formatMonthTitle(visibleMonth, language)}
              </span>
            )}
            <div className={s.datePicker__navigation}>
              <button
                aria-label={t.ui.datePicker.previousMonth}
                className={s.datePicker__navigationButton}
                type="button"
                onClick={handlePreviousMonth}
              >
                <ChevronLeftIcon />
              </button>
              <button
                aria-label={t.ui.datePicker.nextMonth}
                className={s.datePicker__navigationButton}
                type="button"
                onClick={handleNextMonth}
              >
                <ChevronRightIcon />
              </button>
            </div>
          </div>

          <div className={s.datePicker__weekDays}>
            {t.ui.datePicker.weekDays.map((weekDay) => (
              <span className={s.datePicker__weekDay} key={weekDay}>
                {weekDay}
              </span>
            ))}
          </div>

          <div className={s.datePicker__calendarGrid}>
            {calendarDays.map((calendarDay) => {
              const dayOverride = getDayOverride(calendarDay.date, dayOverrides)
              const rangeState =
                dayOverride?.range ?? getRangeState(calendarDay.date, selectedValue, mode)
              const dayState =
                dayOverride?.state ??
                (isSelectedDay(calendarDay.date, selectedValue, mode) ? 'selected' : 'default')

              return (
                <button
                  aria-label={
                    isEditable ? formatDate(calendarDay.date).replaceAll('/', '.') : undefined
                  }
                  className={clsx(
                    s.datePicker__dayCell,
                    rangeState === 'start' && s.datePicker__dayCell_rangeStart,
                    rangeState === 'middle' && s.datePicker__dayCell_rangeMiddle,
                    rangeState === 'end' && s.datePicker__dayCell_rangeEnd,
                    dayState === 'selected' && s.datePicker__dayCell_selected,
                    dayState === 'hover' && s.datePicker__dayCell_hover,
                    dayState === 'active' && s.datePicker__dayCell_active,
                    dayState === 'focus' && s.datePicker__dayCell_focus,
                  )}
                  key={calendarDay.date.toISOString()}
                  type="button"
                  onClick={() => handleSelectDay(calendarDay.date)}
                >
                  <span
                    className={clsx(
                      s.datePicker__day,
                      calendarDay.isWeekend && s.datePicker__day_weekend,
                      !calendarDay.isCurrentMonth && s.datePicker__day_otherMonth,
                      calendarDay.isToday && s.datePicker__day_today,
                    )}
                  >
                    {calendarDay.dayOfMonth}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

const getCalendarDays = (monthDate: Date, today: Date): CalendarDay[] => {
  const year = monthDate.getFullYear()
  const month = monthDate.getMonth()
  const firstDayOfMonth = makeDate(year, month, 1)
  const mondayBasedWeekDay = (firstDayOfMonth.getDay() + 6) % 7
  const startDate = makeDate(year, month, 1 - mondayBasedWeekDay)

  return Array.from({ length: 42 }, (_, dayIndex) => {
    const date = new Date(startDate)
    date.setDate(startDate.getDate() + dayIndex)

    return {
      date,
      dayOfMonth: date.getDate(),
      isCurrentMonth: date.getMonth() === month,
      isToday: isSameDay(date, today),
      isWeekend: date.getDay() === 0 || date.getDay() === 6,
    }
  })
}

const getMonthDate = (value: Date | DateRangeValue | null, fallbackDate: Date): Date => {
  if (!value || (value instanceof Date && Number.isNaN(value.getTime()))) {
    return makeDate(fallbackDate.getFullYear(), fallbackDate.getMonth(), 1)
  }

  const date = value instanceof Date ? value : (value.to ?? value.from ?? defaultSingleDate)

  return makeDate(date.getFullYear(), date.getMonth(), 1)
}

const getDisplayValue = (value: Date | DateRangeValue | null, mode: DatePickerMode): string => {
  if (!value || (value instanceof Date && Number.isNaN(value.getTime()))) {
    return ''
  }

  if (mode === 'single') {
    return value instanceof Date ? formatDate(value) : ''
  }

  if (value instanceof Date) {
    return formatDate(value)
  }

  const from = value.from ? formatDate(value.from) : ''
  const to = value.to ? formatDate(value.to) : ''

  return [from, to].filter(Boolean).join(' - ')
}

const getRangeState = (
  date: Date,
  value: Date | DateRangeValue | null,
  mode: DatePickerMode,
): DatePickerRangeState => {
  if (!value || mode !== 'range' || value instanceof Date || !value.from || !value.to) {
    return 'none'
  }

  if (isSameDay(date, value.from)) {
    return 'start'
  }

  if (isSameDay(date, value.to)) {
    return 'end'
  }

  return date > value.from && date < value.to ? 'middle' : 'none'
}

const isSelectedDay = (
  date: Date,
  value: Date | DateRangeValue | null,
  mode: DatePickerMode,
): boolean => {
  if (!value) {
    return false
  }

  if (mode === 'single') {
    return value instanceof Date && isSameDay(date, value)
  }

  if (value instanceof Date) {
    return isSameDay(date, value)
  }

  return Boolean(
    (value.from && isSameDay(date, value.from)) || (value.to && isSameDay(date, value.to)),
  )
}

const getDayOverride = (
  date: Date,
  dayOverrides: DatePickerDayOverride[],
): DatePickerDayOverride | undefined => {
  return dayOverrides.find((dayOverride) => isSameDay(dayOverride.date, date))
}

const getNextValue = (
  date: Date,
  value: Date | DateRangeValue | null,
  mode: DatePickerMode,
): Date | DateRangeValue => {
  if (mode === 'single') {
    return date
  }

  if (!value || value instanceof Date || !value.from || value.to) {
    return { from: date, to: null }
  }

  if (date < value.from) {
    return { from: date, to: value.from }
  }

  return { from: value.from, to: date }
}

const getDefaultErrorMessage = (mode: DatePickerMode, t: Dictionary): string => {
  return mode === 'range' ? t.ui.datePicker.rangeError : t.ui.datePicker.defaultError
}

const addMonths = (date: Date, months: number): Date => {
  return makeDate(date.getFullYear(), date.getMonth() + months, 1)
}

const formatMonthTitle = (date: Date, language: string): string => {
  return new Intl.DateTimeFormat(language, {
    month: 'long',
    year: 'numeric',
  }).format(date)
}

const formatDate = (date: Date): string => {
  const day = String(date.getDate()).padStart(2, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const year = String(date.getFullYear()).padStart(4, '0')

  return `${day}/${month}/${year}`
}

function makeDate(year: number, month: number, day: number): Date {
  const date = new Date(2000, 0, 1)
  date.setFullYear(year, month, day)
  return date
}

function parseTypedDate(text: string): Date {
  const match = /^(\d{2})[./](\d{2})[./](\d{4})$/.exec(text)
  if (match) {
    const [, dayText, monthText, yearText] = match
    const day = Number(dayText)
    const month = Number(monthText) - 1
    const year = Number(yearText)
    const date = makeDate(year, month, day)
    if (year > 0 && date.getMonth() === month && date.getDate() === day) return date
  }
  return new Date(NaN)
}

const isSameDay = (leftDate: Date, rightDate: Date): boolean => {
  return (
    leftDate.getFullYear() === rightDate.getFullYear() &&
    leftDate.getMonth() === rightDate.getMonth() &&
    leftDate.getDate() === rightDate.getDate()
  )
}
