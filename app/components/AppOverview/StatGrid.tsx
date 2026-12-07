import { Card, Grid, Heading, Stack, Text } from "@greenharness/greenrack-ui"
import { AnimatedNumber } from "~/components/motion/AnimatedNumber"

export interface Stat {
  label: string
  value: string | number
  hint?: string
}

interface StatGridProps {
  stats: ReadonlyArray<Stat>
}

export function StatGrid({ stats }: StatGridProps) {
  // holds-until: greenrack publishes a min-column size token below gridColXs (200 px); 10rem fits 4 cards at the 840 px desktop content width.
  return (
    <Grid minColumnWidth="10rem" gap="md">
      {stats.map((s) => (
        <Card key={s.label} variant="outlined" size="default">
          <Stack gap="xs">
            <Text color="muted" variant="caption">
              {s.label}
            </Text>
            <Heading level={2}>{typeof s.value === "number" ? <AnimatedNumber value={s.value} /> : s.value}</Heading>
            {s.hint && (
              <Text color="muted" variant="caption">
                {s.hint}
              </Text>
            )}
          </Stack>
        </Card>
      ))}
    </Grid>
  )
}
