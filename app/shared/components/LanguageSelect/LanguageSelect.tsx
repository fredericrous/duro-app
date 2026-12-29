import { Select } from "@greenharness/greenrack-ui"
import { supportedLngs } from "~/shared/i18n"

const languageNames: Record<string, string> = {
  en: "English",
  fr: "Français",
}

interface LanguageSelectProps {
  name?: string
  defaultValue?: string
  onValueChange?: (value: string | null) => void
}

export function LanguageSelect({ name = "locale", defaultValue = "en", onValueChange }: LanguageSelectProps) {
  return (
    <Select.Root name={name} defaultValue={defaultValue} initialLabels={languageNames} onValueChange={onValueChange}>
      <Select.Trigger>
        <Select.Value placeholder="Language" />
        <Select.Icon />
      </Select.Trigger>
      <Select.Popup>
        {supportedLngs.map((lng) => (
          <Select.Item key={lng} value={lng}>
            <Select.ItemText>{languageNames[lng] ?? lng}</Select.ItemText>
          </Select.Item>
        ))}
      </Select.Popup>
    </Select.Root>
  )
}
