import { describe, it, expect } from "vitest"
import { useRevalidator } from "react-router"
import { screen, waitFor, fireEvent } from "@testing-library/react"
import { GitKeysSection } from "./GitKeysSection"
import { renderRoute } from "~/test/render-route"
import { t } from "~/test/test-utils"
import type { GitSshKey } from "~/lib/services/ForgejoClient.server"
import type { GitKeysErrorCode, SettingsGitKeysResult } from "~/lib/mutations/settings-git-keys"

const KEY: GitSshKey = {
  id: 7,
  title: "Old laptop",
  fingerprint: "SHA256:abcdef",
  createdAt: "2026-01-01T00:00:00Z",
  keyType: "ssh-ed25519",
}

const VALID_PUBKEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGJx2DEC1yJ8jEhSKKG2wUnGFbUvMW2WMbnUG6XY4LWW fred@laptop"
const PRIVATE_KEY = "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaA==\n-----END OPENSSH PRIVATE KEY-----" // greengate:allow-secret false positive: the body is the word "openssh"

const renderSection = (props: Partial<Parameters<typeof GitKeysSection>[0]> = {}) =>
  renderRoute({
    route: {
      path: "/settings/git",
      Component: (() => (
        <GitKeysSection
          status="ready"
          keys={[]}
          username="fred"
          gitWebUrl="https://git.example.com"
          heading="Git access"
          {...props}
        />
      )) as never,
      loader: () => ({}),
      action: () => ({ gitKeyDeleted: true, keyId: 7 }),
    },
  })

describe("GitKeysSection — states", () => {
  it("account_missing: sign-in CTA + recheck, and NO add controls", async () => {
    renderSection({ status: "account_missing" })
    await waitFor(() => {
      expect(screen.getByText(t("settings.git.accountMissing.title"))).toBeInTheDocument()
    })
    const cta = screen.getByRole("link", { name: t("settings.git.openForge") })
    expect(cta).toHaveAttribute("href", "https://git.example.com")
    // Same tab unless the user opted into new tabs — see useLinkTarget.
    expect(cta).not.toHaveAttribute("target")
    expect(screen.getByRole("button", { name: t("settings.git.accountMissing.recheck") })).toBeInTheDocument()
    expect(screen.queryByText(t("settings.git.add.open"))).not.toBeInTheDocument()
  })

  it("unavailable: calm warning + retry, no add controls", async () => {
    renderSection({ status: "unavailable" })
    await waitFor(() => {
      expect(screen.getByText(t("settings.git.unavailable.title"))).toBeInTheDocument()
    })
    expect(screen.getByRole("button", { name: t("settings.git.unavailable.retry") })).toBeInTheDocument()
    expect(screen.queryByText(t("settings.git.add.open"))).not.toBeInTheDocument()
  })

  it("ready + empty: empty state with the add CTA", async () => {
    renderSection()
    await waitFor(() => {
      expect(screen.getByText(t("settings.git.empty.message"))).toBeInTheDocument()
    })
  })

  it("ready + keys: rows carry title, fingerprint, and a per-key delete label", async () => {
    renderSection({ keys: [KEY] })
    await waitFor(() => {
      expect(screen.getByText("Old laptop")).toBeInTheDocument()
    })
    expect(screen.getByText("SHA256:abcdef")).toBeInTheDocument()
    // distinct accessible name per row (the api-keys page gets this wrong)
    expect(
      screen.getByRole("button", { name: t("settings.git.list.deleteAria").replace("{{title}}", "Old laptop") }),
    ).toBeInTheDocument()
  })
})

describe("GitKeysSection — add form", () => {
  const openForm = async () => {
    renderSection()
    await waitFor(() => {
      expect(screen.getAllByText(t("settings.git.add.open")).length).toBeGreaterThan(0)
    })
    fireEvent.click(screen.getAllByRole("button", { name: t("settings.git.add.open") })[0])
    await waitFor(() => {
      expect(screen.getByLabelText(t("settings.git.add.keyLabel"))).toBeInTheDocument()
    })
  }

  it("pasting a PRIVATE key clears the field immediately and shows the panic panel", async () => {
    await openForm()
    const textarea = screen.getByLabelText(t("settings.git.add.keyLabel"))
    fireEvent.change(textarea, { target: { value: PRIVATE_KEY } })
    await waitFor(() => {
      expect(screen.getByText(t("settings.git.privateKey.title"))).toBeInTheDocument()
    })
    expect((textarea as HTMLTextAreaElement).value).toBe("")
    // nothing submittable either — the key field is empty again
    expect(screen.getByRole("button", { name: t("settings.git.add.submit") })).toBeDisabled()
  })

  it("a valid key prefills the title from its comment and enables submit", async () => {
    await openForm()
    const textarea = screen.getByLabelText(t("settings.git.add.keyLabel"))
    fireEvent.change(textarea, { target: { value: VALID_PUBKEY } })
    await waitFor(() => {
      expect((screen.getByLabelText(t("settings.git.add.titleLabel")) as HTMLInputElement).value).toBe("fred@laptop")
    })
    expect(screen.getByText(t("settings.git.add.titleAutofilled"))).toBeInTheDocument()
    expect(screen.getByRole("button", { name: t("settings.git.add.submit") })).toBeEnabled()
  })

  it("a malformed key shows the inline validation error on blur", async () => {
    await openForm()
    const textarea = screen.getByLabelText(t("settings.git.add.keyLabel"))
    fireEvent.change(textarea, { target: { value: "ssh-weird notakey" } })
    fireEvent.blur(textarea)
    await waitFor(() => {
      expect(screen.getByText(t("settings.git.validation.unsupported_type"))).toBeInTheDocument()
    })
  })
})

describe("GitKeysSection — delete", () => {
  it("delete opens a confirm dialog naming title and fingerprint", async () => {
    renderSection({ keys: [KEY] })
    await waitFor(() => {
      expect(screen.getByText("Old laptop")).toBeInTheDocument()
    })
    fireEvent.click(
      screen.getByRole("button", { name: t("settings.git.list.deleteAria").replace("{{title}}", "Old laptop") }),
    )
    await waitFor(() => {
      expect(screen.getByText(t("settings.git.delete.title"))).toBeInTheDocument()
    })
    expect(screen.getAllByText("SHA256:abcdef").length).toBeGreaterThan(1) // row + dialog
    expect(screen.getByRole("button", { name: t("settings.git.delete.confirm") })).toBeInTheDocument()
    // the localized cancel is passed explicitly (DS default would leak English)
    expect(screen.getAllByText(t("common.cancel")).length).toBeGreaterThan(0)
  })
})

type Status = Parameters<typeof GitKeysSection>[0]["status"]

const NEW_KEY: GitSshKey = { ...KEY, id: 8, title: "New laptop", createdAt: "2026-02-01T00:00:00Z" }

const ADDED: SettingsGitKeysResult = {
  gitKeyAdded: true,
  id: NEW_KEY.id,
  title: NEW_KEY.title,
  fingerprint: NEW_KEY.fingerprint,
  alreadyPresent: false,
}

interface Server {
  status: Status
  keys: GitSshKey[]
  result: SettingsGitKeysResult
  posted: Record<string, FormDataEntryValue>[]
  loads: number
  gate: Promise<void> | null
}

/** A section whose loader and action the test drives: it can change the status,
 *  hold a revalidation pending, choose the action result and read what was posted. */
function renderDriven(initial: { status?: Status; result?: SettingsGitKeysResult } = {}) {
  const server: Server = {
    status: initial.status ?? "ready",
    keys: [KEY],
    result: initial.result ?? ADDED,
    posted: [],
    loads: 0,
    gate: null,
  }
  function Driven({ loaderData }: { loaderData: { status: Status; keys: GitSshKey[] } }) {
    const revalidator = useRevalidator()
    return (
      <>
        <button type="button" onClick={() => revalidator.revalidate()}>
          harness reload
        </button>
        <GitKeysSection
          status={loaderData.status}
          keys={loaderData.keys}
          username="fred"
          gitWebUrl="https://git.example.com"
          heading="Git access"
        />
      </>
    )
  }
  renderRoute({
    route: {
      path: "/settings/git",
      Component: Driven,
      loader: async () => {
        await server.gate
        server.loads += 1
        return { status: server.status, keys: server.keys }
      },
      action: async ({ request }) => {
        server.posted.push(Object.fromEntries(await request.formData()))
        if ("gitKeyAdded" in server.result) server.keys = [KEY, NEW_KEY]
        return server.result
      },
    },
  })
  return server
}

const reloadAs = async (server: Server, status: Status) => {
  const before = server.loads
  server.status = status
  fireEvent.click(screen.getByRole("button", { name: "harness reload" }))
  await waitFor(() => expect(server.loads).toBeGreaterThan(before))
}

const keyBox = () => screen.getByRole("textbox", { name: new RegExp(t("settings.git.add.keyLabel")) })
const titleBox = () => screen.getByRole("textbox", { name: new RegExp(t("settings.git.add.titleLabel")) })
const addButton = () => screen.getByRole("button", { name: t("settings.git.add.open") })

const openDraft = async () => {
  await screen.findByText("Old laptop")
  fireEvent.click(addButton())
  await waitFor(() => expect(keyBox()).toHaveFocus())
}

const submitDraft = () => {
  fireEvent.change(keyBox(), { target: { value: VALID_PUBKEY } })
  fireEvent.click(screen.getByRole("button", { name: t("settings.git.add.submit") }))
}

const expectFreshDraft = () => {
  expect(keyBox()).toHaveValue("")
  expect(titleBox()).toHaveValue("")
  expect(keyBox()).not.toHaveAttribute("aria-invalid", "true")
  expect(titleBox()).not.toHaveAttribute("aria-invalid", "true")
  fireEvent.change(keyBox(), { target: { value: VALID_PUBKEY } })
  expect(titleBox()).toHaveValue("fred@laptop")
}

describe("GitKeysSection — failed add", () => {
  const CASES: Record<GitKeysErrorCode, { field: "title" | "key" | null; copy: string }> = {
    account_missing: { field: null, copy: "settings.git.errors.account_missing" },
    unauthorized: { field: null, copy: "settings.git.errors.unauthorized" },
    unconfigured: { field: null, copy: "settings.git.errors.unconfigured" },
    unavailable: { field: null, copy: "settings.git.errors.unavailable" },
    invalid_key: { field: "key", copy: "settings.git.errors.invalid_key" },
    key_in_use: { field: "key", copy: "settings.git.errors.key_in_use" },
    title_taken: { field: "title", copy: "settings.git.errors.title_taken" },
    key_not_found: { field: "key", copy: "settings.git.errors.key_not_found" },
    too_many_keys: { field: "key", copy: "settings.git.errors.too_many_keys" },
    unknown: { field: "key", copy: "settings.git.errors.unknown" },
    private_key: { field: "key", copy: "settings.git.validation.private_key" },
    multiline: { field: "key", copy: "settings.git.validation.multiline" },
    too_long: { field: "key", copy: "settings.git.validation.too_long" },
    bad_shape: { field: "key", copy: "settings.git.validation.bad_shape" },
    unsupported_type: { field: "key", copy: "settings.git.validation.unsupported_type" },
    weak_algorithm: { field: "key", copy: "settings.git.validation.weak_algorithm" },
    bad_base64: { field: "key", copy: "settings.git.validation.bad_base64" },
    type_mismatch: { field: "key", copy: "settings.git.validation.type_mismatch" },
    title_required: { field: "title", copy: "settings.git.validation.title_required" },
    title_too_long: { field: "title", copy: "settings.git.validation.title_too_long" },
  }

  it.each(Object.entries(CASES))("%s marks the right field", async (code, { field, copy }) => {
    renderDriven({ result: { gitKeyError: code as GitKeysErrorCode } })
    await openDraft()
    submitDraft()
    await screen.findAllByText(t(copy))
    for (const [name, box] of [
      ["key", keyBox()],
      ["title", titleBox()],
    ] as const) {
      if (name === field) {
        expect(box).toHaveAttribute("aria-invalid", "true")
        expect(box).toHaveAccessibleDescription(expect.stringContaining(t(copy)))
      } else {
        expect(box).not.toHaveAttribute("aria-invalid", "true")
        expect(box).not.toHaveAccessibleDescription(expect.stringContaining(t(copy)))
      }
    }
  })
})

describe("GitKeysSection — focus, posts and drafts", () => {
  it("a successful add posts the fields, closes the form and focuses the new row", async () => {
    const server = renderDriven()
    await openDraft()
    submitDraft()
    await waitFor(() => {
      expect(document.activeElement).toHaveTextContent("New laptop")
      expect(document.activeElement).not.toHaveTextContent("Old laptop")
    })
    expect(server.posted).toEqual([{ intent: "addGitKey", publicKey: VALID_PUBKEY, title: "fred@laptop" }])
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
    fireEvent.click(addButton())
    expectFreshDraft()
  })

  it("Cancel focuses the Add wrapper and resets the draft", async () => {
    renderDriven()
    await openDraft()
    fireEvent.change(titleBox(), { target: { value: "typed by hand" } })
    fireEvent.change(keyBox(), { target: { value: "ssh-weird notakey" } })
    fireEvent.blur(keyBox())
    expect(keyBox()).toHaveAttribute("aria-invalid", "true")
    fireEvent.click(screen.getByRole("button", { name: t("common.cancel") }))
    await waitFor(() => expect(addButton().parentElement).toHaveFocus())
    fireEvent.click(addButton())
    expectFreshDraft()
  })

  it("a confirmed delete posts the key id and focuses the Add wrapper", async () => {
    const server = renderDriven({ result: { gitKeyDeleted: true, keyId: KEY.id } })
    await screen.findByText("Old laptop")
    fireEvent.click(
      screen.getByRole("button", { name: t("settings.git.list.deleteAria").replace("{{title}}", "Old laptop") }),
    )
    fireEvent.click(await screen.findByRole("button", { name: t("settings.git.delete.confirm") }))
    await screen.findByText(t("settings.git.delete.success"))
    await waitFor(() => expect(addButton().parentElement).toHaveFocus())
    expect(server.posted).toEqual([{ intent: "deleteGitKey", keyId: "7" }])
  })

  it("a typed draft survives ready, unavailable, ready", async () => {
    const server = renderDriven()
    await openDraft()
    fireEvent.change(keyBox(), { target: { value: VALID_PUBKEY } })
    fireEvent.change(titleBox(), { target: { value: "typed by hand" } })
    await reloadAs(server, "unavailable")
    await screen.findByText(t("settings.git.unavailable.title"))
    await reloadAs(server, "ready")
    await screen.findByText("Old laptop")
    expect(keyBox()).toHaveValue(VALID_PUBKEY)
    expect(titleBox()).toHaveValue("typed by hand")
  })
})

describe("GitKeysSection — recheck and retry", () => {
  const hold = (server: Server) => {
    let release = () => {}
    server.gate = new Promise<void>((resolve) => {
      release = resolve
    })
    return () => release()
  }

  it("disables the retry button under its pending label", async () => {
    const server = renderDriven({ status: "unavailable" })
    const retry = await screen.findByRole("button", { name: t("settings.git.unavailable.retry") })
    const release = hold(server)
    fireEvent.click(retry)
    expect(await screen.findByRole("button", { name: t("settings.git.unavailable.retrying") })).toBeDisabled()
    release()
    expect(await screen.findByRole("button", { name: t("settings.git.unavailable.retry") })).toBeEnabled()
  })

  it("disables the recheck button while pending, then keeps 'still missing' across statuses", async () => {
    const server = renderDriven({ status: "account_missing" })
    const stillMissing = t("settings.git.accountMissing.stillMissing")
    const recheck = await screen.findByRole("button", { name: t("settings.git.accountMissing.recheck") })
    expect(screen.queryByText(stillMissing)).not.toBeInTheDocument()
    const release = hold(server)
    fireEvent.click(recheck)
    expect(await screen.findByRole("button", { name: t("settings.git.accountMissing.rechecking") })).toBeDisabled()
    expect(screen.queryByText(stillMissing)).not.toBeInTheDocument()
    release()
    expect(await screen.findByText(stillMissing)).toBeInTheDocument()
    server.gate = null
    await reloadAs(server, "unavailable")
    await screen.findByText(t("settings.git.unavailable.title"))
    await reloadAs(server, "account_missing")
    expect(await screen.findByText(stillMissing)).toBeInTheDocument()
  })
})
