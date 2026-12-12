import type { SelectOption } from '@/shared/ui/select'

export type EditProfileFormValues = {
  username: string
  firstName: string
  lastName: string
  dateOfBirth: Date | null
  country: string
  city: string
  aboutMe: string
}

export type EditProfileDirtyFields = Partial<Record<keyof EditProfileFormValues, boolean>>

export type EditProfileFormProps = {
  onSaveStart?: () => (() => void) | null
  saveDisabled?: boolean
  locationDisabled?: boolean
  initialValues: EditProfileFormValues
  countryOptions: SelectOption[]
  cityOptionsByCountryValue: Record<string, SelectOption[]>
  onSubmitAction: (
    values: EditProfileFormValues,
    dirtyFields: EditProfileDirtyFields,
  ) => Promise<EditProfileFormValues>
}
