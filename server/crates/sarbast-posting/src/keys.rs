//! System account keys (`ledger.account.system_key`). Posting code addresses accounts by these
//! keys, never by code, so a company may number its chart freely.

pub const CASH: &str = "cash";
pub const BANK: &str = "bank";
pub const AR: &str = "ar";
pub const AP: &str = "ap";
pub const SALES: &str = "sales";
pub const SALES_RETURNS: &str = "sales_returns";
pub const PURCHASES: &str = "purchases";
pub const COGS: &str = "cogs";
pub const INVENTORY: &str = "inventory";
pub const TAX_PAYABLE: &str = "tax_payable";
pub const TAX_RECEIVABLE: &str = "tax_receivable";
pub const ROUNDING: &str = "rounding";
pub const RETAINED_EARNINGS: &str = "retained_earnings";
pub const OPENING_BALANCE: &str = "opening_balance";
pub const STOCK_ADJUSTMENT: &str = "stock_adjustment";
pub const CASH_OVER_SHORT: &str = "cash_over_short";
pub const FX_GAIN_LOSS: &str = "fx_gain_loss";
/// Both sides of a currency exchange; nets to zero in the base unit and holds the open position.
pub const FX_CLEARING: &str = "fx_clearing";
/// Received cheques not yet collected by the bank.
pub const CHEQUES_ON_HAND: &str = "cheques_on_hand";
/// Issued cheques the bank has not paid yet.
pub const CHEQUES_PAYABLE: &str = "cheques_payable";

/// Every system key, in a stable order.
pub const ALL: [&str; 18] = [
    CASH,
    BANK,
    AR,
    AP,
    SALES,
    SALES_RETURNS,
    PURCHASES,
    COGS,
    INVENTORY,
    TAX_PAYABLE,
    TAX_RECEIVABLE,
    ROUNDING,
    RETAINED_EARNINGS,
    OPENING_BALANCE,
    STOCK_ADJUSTMENT,
    CASH_OVER_SHORT,
    FX_GAIN_LOSS,
    FX_CLEARING,
];

/// English name of a control account made on first use, when setup sent none in the owner's language.
pub fn default_name(key: &str) -> &str {
    match key {
        "cash" => "Cash",
        "bank" => "Bank",
        "ar" => "Accounts receivable",
        "ap" => "Accounts payable",
        "sales" => "Sales",
        "sales_returns" => "Sales returns",
        "purchases" => "Purchases",
        "cogs" => "Cost of goods sold",
        "inventory" => "Inventory",
        "tax_payable" => "Tax payable",
        "tax_receivable" => "Tax receivable",
        "rounding" => "Rounding differences",
        "retained_earnings" => "Retained earnings",
        "opening_balance" => "Opening balance equity",
        "stock_adjustment" => "Stock adjustments",
        "cash_over_short" => "Cash over and short",
        "fx_gain_loss" => "Exchange gain and loss",
        "fx_clearing" => "Currency exchange clearing",
        "cheques_on_hand" => "Cheques on hand",
        "cheques_payable" => "Cheques payable",
        other => other,
    }
}

/// Ledger account type each system key must have (`asset`, `liability`, `equity`, `income`,
/// `expense`). The testkit uses it to build a chart; setup code may use it to validate one.
pub fn account_type(key: &str) -> Option<&'static str> {
    Some(match key {
        CASH | BANK | AR | INVENTORY | TAX_RECEIVABLE | FX_CLEARING | CHEQUES_ON_HAND => "asset",
        AP | TAX_PAYABLE | CHEQUES_PAYABLE => "liability",
        RETAINED_EARNINGS | OPENING_BALANCE => "equity",
        SALES | SALES_RETURNS | FX_GAIN_LOSS => "income",
        PURCHASES | COGS | ROUNDING | STOCK_ADJUSTMENT | CASH_OVER_SHORT => "expense",
        _ => return None,
    })
}
