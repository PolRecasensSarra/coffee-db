# packages/ui

React components shared by `web/` and `admin/`, styled with Tailwind classes
(the app that uses them adds `@source` for this folder). No component here
knows about the API.

- `Button`, `TextField`, `TextArea`, `Select`, `Checkbox`, `Badge`, `Notice`.
- `Dialog`, `ConfirmDialog` on the native `<dialog>`.
- `SafeLink`: user text becomes a link only if it is an `https://` URL.
- `StatusBadge`: the state of a coffee.
- `CoffeeForm`: every field a client may send, validated with
  `coffeeSubmissionSchema`.

User content is always rendered as text, never as HTML.
