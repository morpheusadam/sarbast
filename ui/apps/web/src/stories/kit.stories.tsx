import {
  Button,
  type DataColumn,
  DataTable,
  FormField,
  Input,
  Kbd,
  KEYS,
  NativeSelect,
  StatusChip,
  Toaster,
  useToast,
} from "@sarbast/ui-kit";
import type { Meta, StoryObj } from "@storybook/react-vite";

type Density = "compact" | "comfortable";

interface Row {
  id: string;
  name: string;
  amount: number;
}

const ROWS: Row[] = [
  { id: "1", name: "کالای نمونه", amount: 1250000 },
  { id: "2", name: "علی رضایی", amount: 480000 },
  { id: "3", name: "فروشگاه می‌خک", amount: 92000 },
];

const COLUMNS: DataColumn<Row>[] = [
  { id: "name", header: "نام", cell: (r) => r.name, sortValue: (r) => r.name },
  { id: "amount", header: "مبلغ", cell: (r) => r.amount.toLocaleString("fa-IR"), align: "end" },
];

function ToastButtons() {
  const toast = useToast();
  return (
    <div className="flex flex-wrap gap-2">
      {(["success", "warning", "error"] as const).map((type) => (
        <Button key={type} variant="outline" onClick={() => toast.add({ title: type, type })}>
          {type}
        </Button>
      ))}
    </div>
  );
}

/** Controls, form, table and toasts in one density, as the screens use them. */
function KitSheet({ density }: { density: Density }) {
  return (
    <Toaster closeLabel="بستن">
      <div data-density={density} dir="rtl" lang="fa" className="flex max-w-xl flex-col gap-4 p-6">
        <div className="flex flex-wrap gap-2">
          <Button>
            ذخیره <Kbd>{KEYS.save.label}</Kbd>
          </Button>
          <Button variant="outline">
            انصراف <Kbd>{KEYS.close.label}</Kbd>
          </Button>
          <Button variant="destructive">حذف</Button>
          <StatusChip tone="draft">پیش‌نویس</StatusChip>
          <StatusChip tone="posted">ثبت‌شده</StatusChip>
        </div>
        <FormField label="طرف حساب" htmlFor="party" inline hint="F3">
          <Input id="party" />
        </FormField>
        <FormField label="انبار" htmlFor="store" inline>
          <NativeSelect id="store">
            <option>اصلی</option>
          </NativeSelect>
        </FormField>
        <DataTable columns={COLUMNS} rows={ROWS} rowId={(r) => r.id} searchText={(r) => r.name} selectable />
        <ToastButtons />
      </div>
    </Toaster>
  );
}

const meta: Meta<typeof KitSheet> = { title: "Kit/Density", component: KitSheet };
export default meta;

type Story = StoryObj<typeof KitSheet>;

export const Compact: Story = { args: { density: "compact" } };
export const Comfortable: Story = { args: { density: "comfortable" } };
