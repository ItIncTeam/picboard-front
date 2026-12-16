'use client'

import { useId, useRef, useState, type FormEvent } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'

import { useI18n } from '@/shared/lib/i18n'
import { Button } from '@/shared/ui/button'
import { DatePicker } from '@/shared/ui/date-picker'
import { Input } from '@/shared/ui/input'
import { Select, type SelectOption } from '@/shared/ui/select'
import { TextArea } from '@/shared/ui/text-area/TextArea'
import { DocModal } from '@/widgets/doc-modal'

import { getEditProfileErrors } from '../model/editProfileErrors'
import { createEditProfileValidationRules } from '../model/editProfileValidation'
import type { EditProfileFormProps, EditProfileFormValues } from '../model/types'
import { useProfileLocationLookup } from '../model/useProfileLocationLookup'
import styles from './edit-profile-form.module.css'

const emptyLocation = 'no-location'

export function EditProfileForm({
  cityOptionsByCountryValue,
  countryOptions,
  initialValues,
  locationLookup = false,
  onSubmitAction,
  onSaveStart,
  saveDisabled = false,
}: EditProfileFormProps) {
  const { language, t } = useI18n()
  const formId = useId()
  const submitInFlightRef = useRef(false)
  const [isPrivacyPolicyOpen, setIsPrivacyPolicyOpen] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [countriesOpened, setCountriesOpened] = useState(false)
  const [citiesOpened, setCitiesOpened] = useState(false)
  const [citySearch, setCitySearch] = useState('')
  const [chosenCity, setChosenCity] = useState<SelectOption>()
  const validationRules = createEditProfileValidationRules(t.profile.edit)
  const {
    clearErrors,
    control,
    handleSubmit,
    reset,
    setError,
    setValue,
    formState: { dirtyFields, isDirty, isSubmitting, isValid },
  } = useForm<EditProfileFormValues>({
    defaultValues: initialValues,
    mode: 'onChange',
  })
  const selectedCountry = useWatch({ control, name: 'country' })
  const cities = useProfileLocationLookup(
    locationLookup && Boolean(selectedCountry) && citiesOpened,
    selectedCountry,
    citySearch.trim(),
  )
  const countries = useProfileLocationLookup(locationLookup && countriesOpened)

  const toOption = ({ id, name, nameRu }: (typeof cities.locations)[number]): SelectOption => ({
    value: id,
    label: language === 'ru' ? (nameRu ?? name) : name,
  })
  const availableCountries = countries.locations.map(toOption)
  const availableCities = cities.locations.map(toOption)
  const savedCities = cityOptionsByCountryValue[selectedCountry] ?? []

  const lookupStatus = (lookup: typeof cities) => {
    if (lookup.loading) return <p role="status">{t.profile.edit.locationLoading}</p>
    if (lookup.failed) {
      return (
        <>
          <p role="alert">{t.profile.edit.locationLoadFailed}</p>
          <Button type="button" variant="textButton" disabled={isSubmitting} onClick={lookup.retry}>
            {t.profile.edit.locationRetry}
          </Button>
        </>
      )
    }
    return null
  }

  const onSubmit = async (values: EditProfileFormValues): Promise<void> => {
    const finishSave = onSaveStart?.()
    if (finishSave === null) return
    clearErrors()
    setSubmitError(null)

    try {
      const savedValues = await onSubmitAction(values, dirtyFields)
      reset(savedValues)
    } catch (error) {
      const fieldErrors = getEditProfileErrors(error, t.profile.edit)
      if (fieldErrors.length === 0) setSubmitError(t.profile.edit.saveFailed)
      for (const { field, message, type } of fieldErrors) setError(field, { message, type })
    } finally {
      finishSave?.()
    }
  }

  const submitForm = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (submitInFlightRef.current || saveDisabled) return
    submitInFlightRef.current = true
    try {
      await handleSubmit(onSubmit)(event)
    } finally {
      submitInFlightRef.current = false
    }
  }

  return (
    <section aria-labelledby="edit-profile-title" className={styles.root}>
      <form className={styles.form} id={formId} noValidate onSubmit={submitForm}>
        <h1 className={styles.visuallyHidden} id="edit-profile-title">
          {t.profile.edit.generalInformation}
        </h1>

        <Controller
          control={control}
          name="username"
          rules={validationRules.username}
          render={({ field, fieldState }) => (
            <Input
              {...field}
              disabled={isSubmitting}
              autoComplete="username"
              error={fieldState.error?.message}
              label={t.profile.edit.username}
            />
          )}
        />

        <Controller
          control={control}
          name="firstName"
          rules={validationRules.firstName}
          render={({ field, fieldState }) => (
            <Input
              {...field}
              disabled={isSubmitting}
              autoComplete="given-name"
              error={fieldState.error?.message}
              label={t.profile.edit.firstName}
            />
          )}
        />

        <Controller
          control={control}
          name="lastName"
          rules={validationRules.lastName}
          render={({ field, fieldState }) => (
            <Input
              {...field}
              disabled={isSubmitting}
              autoComplete="family-name"
              error={fieldState.error?.message}
              label={t.profile.edit.lastName}
            />
          )}
        />

        <Controller
          control={control}
          name="dateOfBirth"
          rules={validationRules.dateOfBirth}
          render={({ field, fieldState }) => (
            <div>
              <DatePicker
                disabled={isSubmitting}
                editable
                className={styles.dateOfBirthField}
                errorMessage={fieldState.error?.message}
                label={t.profile.edit.dateOfBirth}
                onBlur={field.onBlur}
                onValueChange={(value) => {
                  if (!isSubmitting && (value === null || value instanceof Date)) {
                    field.onChange(value)
                  }
                }}
                value={field.value}
              />
              {field.value && !Number.isNaN(field.value.getTime()) ? (
                <Button
                  disabled={isSubmitting}
                  type="button"
                  variant="textButton"
                  onClick={() => field.onChange(null)}
                >
                  {t.profile.edit.clearDateOfBirth}
                </Button>
              ) : null}
              {fieldState.error?.type === 'minimumAge' ? (
                <p className={styles.privacyPolicyHint}>
                  {t.profile.edit.privacyPolicyHint}{' '}
                  <button
                    className={styles.privacyPolicyLink}
                    onClick={() => setIsPrivacyPolicyOpen(true)}
                    type="button"
                  >
                    {t.profile.edit.privacyPolicy}
                  </button>
                </p>
              ) : null}
            </div>
          )}
        />

        <div className={styles.locationFields}>
          <Controller
            control={control}
            name="country"
            render={({ field, fieldState }) => {
              const saved = countryOptions.find(({ value }) => value === field.value)
              const options = locationLookup
                ? withSelection(availableCountries, saved, t.profile.edit.noCountry)
                : countryOptions
              return (
                <div>
                  <Select
                    disabled={isSubmitting}
                    errorMessage={fieldState.error?.message}
                    label={t.profile.edit.selectYourCountry}
                    onBlur={field.onBlur}
                    onOpenChange={(open) => {
                      if (open) setCountriesOpened(true)
                    }}
                    onValueChange={(value) => {
                      const country = value === emptyLocation ? '' : value
                      if (country !== field.value) {
                        setValue('city', '', { shouldDirty: true, shouldValidate: true })
                        setChosenCity(undefined)
                        setCitySearch('')
                        setCitiesOpened(false)
                      }
                      field.onChange(country)
                    }}
                    options={options}
                    placeholder={t.profile.edit.country}
                    value={field.value || (locationLookup ? emptyLocation : '')}
                  />
                  {lookupStatus(countries)}
                </div>
              )
            }}
          />

          <Controller
            control={control}
            name="city"
            render={({ field, fieldState }) => {
              const saved =
                chosenCity?.value === field.value
                  ? chosenCity
                  : savedCities.find(({ value }) => value === field.value)
              const options = locationLookup
                ? withSelection(availableCities, saved, t.profile.edit.noCity)
                : savedCities
              return (
                <div>
                  <Select
                    disabled={
                      isSubmitting || !selectedCountry || (!locationLookup && !options.length)
                    }
                    errorMessage={fieldState.error?.message}
                    label={t.profile.edit.selectYourCity}
                    onBlur={field.onBlur}
                    onOpenChange={(open) => {
                      if (open) setCitiesOpened(true)
                    }}
                    onValueChange={(value) => {
                      setChosenCity(options.find((option) => option.value === value))
                      field.onChange(value === emptyLocation ? '' : value)
                    }}
                    options={options}
                    placeholder={t.profile.edit.city}
                    value={field.value || (locationLookup ? emptyLocation : '')}
                  />
                  {locationLookup && selectedCountry ? (
                    <div className={styles.locationSearch}>
                      <Input
                        aria-label={t.profile.edit.searchCities}
                        disabled={isSubmitting}
                        placeholder={t.profile.edit.searchCities}
                        type="search"
                        value={citySearch}
                        onChange={(event) => {
                          setCitiesOpened(true)
                          setCitySearch(event.target.value)
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.preventDefault()
                        }}
                      />
                      {lookupStatus(cities)}
                      {citiesOpened &&
                      !cities.loading &&
                      !cities.failed &&
                      !availableCities.length ? (
                        <p role="status">{t.profile.edit.noCitiesFound}</p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            }}
          />
        </div>

        <Controller
          control={control}
          name="aboutMe"
          rules={validationRules.aboutMe}
          render={({ field, fieldState }) => (
            <TextArea
              {...field}
              disabled={isSubmitting}
              className={styles.aboutMeField}
              error={fieldState.error?.message}
              label={t.profile.edit.aboutMe}
              rows={4}
            />
          )}
        />

        {submitError ? <p role="alert">{submitError}</p> : null}
      </form>

      <div className={styles.actions}>
        <Button
          disabled={!isDirty || !isValid || saveDisabled}
          form={formId}
          loading={isSubmitting}
          loadingText={t.profile.edit.saving}
          type="submit"
        >
          {t.profile.edit.saveChanges}
        </Button>
      </div>
      {isPrivacyPolicyOpen ? (
        <DocModal kind="privacy" onCloseAction={() => setIsPrivacyPolicyOpen(false)} />
      ) : null}
    </section>
  )
}

function withSelection(
  options: SelectOption[],
  selected: SelectOption | undefined,
  emptyLabel: string,
) {
  const clearOption = { value: emptyLocation, label: emptyLabel }
  if (selected && !options.some(({ value }) => value === selected.value)) {
    return [clearOption, selected, ...options]
  }
  return [clearOption, ...options]
}
