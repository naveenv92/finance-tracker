package main

import (
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	_ "github.com/mattn/go-sqlite3"
)

var db *sql.DB

// GetAppDataDir returns the application data directory path
// Creates the directory if it doesn't exist
func GetAppDataDir() (string, error) {
	homeDir, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("failed to get home directory: %w", err)
	}

	appDir := filepath.Join(homeDir, ".finance-tracker")

	// Create directory if it doesn't exist
	if err := os.MkdirAll(appDir, 0755); err != nil {
		return "", fmt.Errorf("failed to create app directory: %w", err)
	}

	return appDir, nil
}

// GetDatabasePath returns the full path to the database file
func GetDatabasePath() (string, error) {
	appDir, err := GetAppDataDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(appDir, "data.db"), nil
}

// Database represents a finance database
type Database struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	CreatedAt    time.Time `json:"createdAt"`
	LastModified time.Time `json:"lastModified"`
}

// Category represents a transaction category
type Category struct {
	ID         string    `json:"id"`
	DatabaseID string    `json:"databaseId,omitempty"`
	Name       string    `json:"name"`
	Color      string    `json:"color"`
	Emoji      string    `json:"emoji,omitempty"`
	CreatedAt  time.Time `json:"createdAt"`
}

// Transaction represents a financial transaction
type Transaction struct {
	ID               string    `json:"id"`
	DatabaseID       string    `json:"databaseId,omitempty"`
	Date             string    `json:"date"` // YYYY-MM-DD format
	Merchant         string    `json:"merchant"`
	OriginalMerchant string    `json:"originalMerchant"`
	Amount           float64   `json:"amount"`
	CategoryID       *string   `json:"categoryId"`
	Splits           string    `json:"splits,omitempty"` // JSON array stored as string
	Reviewed          bool      `json:"reviewed"`
	ImportedAt        time.Time `json:"importedAt"`
	Notes             string    `json:"notes,omitempty"`
	Source            string    `json:"source,omitempty"` // Name of the template used to import
	PossibleDuplicate bool      `json:"possibleDuplicate,omitempty"`
}

// InitDB initializes the SQLite database and creates tables
func InitDB() error {
	dbPath, err := GetDatabasePath()
	if err != nil {
		return fmt.Errorf("failed to get database path: %w", err)
	}

	db, err = sql.Open("sqlite3", dbPath)
	if err != nil {
		return fmt.Errorf("failed to open database: %w", err)
	}

	// Test connection
	if err = db.Ping(); err != nil {
		return fmt.Errorf("failed to connect to database: %w", err)
	}

	// Create tables
	schema := `
	CREATE TABLE IF NOT EXISTS databases (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		created_at DATETIME NOT NULL,
		last_modified DATETIME NOT NULL
	);

	CREATE TABLE IF NOT EXISTS transactions (
		id TEXT PRIMARY KEY,
		database_id TEXT NOT NULL,
		date TEXT NOT NULL,
		merchant TEXT NOT NULL,
		original_merchant TEXT NOT NULL,
		amount REAL NOT NULL,
		category_id TEXT,
		splits TEXT,
		reviewed BOOLEAN NOT NULL DEFAULT 0,
		imported_at DATETIME NOT NULL,
		notes TEXT,
		source TEXT,
		possible_duplicate BOOLEAN NOT NULL DEFAULT 0,
		FOREIGN KEY (database_id) REFERENCES databases(id) ON DELETE CASCADE
	);

	CREATE TABLE IF NOT EXISTS categories (
		id TEXT PRIMARY KEY,
		database_id TEXT NOT NULL,
		name TEXT NOT NULL,
		color TEXT NOT NULL,
		emoji TEXT,
		created_at DATETIME NOT NULL,
		FOREIGN KEY (database_id) REFERENCES databases(id) ON DELETE CASCADE
	);

	CREATE TABLE IF NOT EXISTS templates (
		id TEXT PRIMARY KEY,
		database_id TEXT NOT NULL,
		name TEXT NOT NULL,
		date_column TEXT NOT NULL,
		merchant_column TEXT NOT NULL,
		amount_column TEXT NOT NULL,
		debit_column TEXT NOT NULL DEFAULT '',
		credit_column TEXT NOT NULL DEFAULT '',
		date_format TEXT NOT NULL,
		debit_sign TEXT NOT NULL DEFAULT 'positive',
		owner_name TEXT NOT NULL DEFAULT '',
		created_at DATETIME NOT NULL,
		FOREIGN KEY (database_id) REFERENCES databases(id) ON DELETE CASCADE
	);

	CREATE TABLE IF NOT EXISTS merchant_mappings (
		id TEXT PRIMARY KEY,
		database_id TEXT NOT NULL,
		original_merchant TEXT NOT NULL,
		mapped_merchant TEXT NOT NULL,
		created_at DATETIME NOT NULL,
		updated_at DATETIME NOT NULL,
		UNIQUE(database_id, original_merchant),
		FOREIGN KEY (database_id) REFERENCES databases(id) ON DELETE CASCADE
	);

	CREATE TABLE IF NOT EXISTS database_settings (
		database_id TEXT PRIMARY KEY,
		owner_name TEXT NOT NULL DEFAULT '',
		default_split_person TEXT NOT NULL DEFAULT '',
		FOREIGN KEY (database_id) REFERENCES databases(id) ON DELETE CASCADE
	);

	CREATE TABLE IF NOT EXISTS settlements (
		id TEXT PRIMARY KEY,
		database_id TEXT NOT NULL,
		from_person TEXT NOT NULL,
		to_person TEXT NOT NULL,
		amount REAL NOT NULL,
		date TEXT NOT NULL,
		notes TEXT,
		created_at DATETIME NOT NULL,
		FOREIGN KEY (database_id) REFERENCES databases(id) ON DELETE CASCADE
	);

	CREATE INDEX IF NOT EXISTS idx_transactions_database_id ON transactions(database_id);
	CREATE INDEX IF NOT EXISTS idx_transactions_reviewed ON transactions(reviewed);
	CREATE INDEX IF NOT EXISTS idx_categories_database_id ON categories(database_id);
	CREATE INDEX IF NOT EXISTS idx_templates_database_id ON templates(database_id);
	CREATE INDEX IF NOT EXISTS idx_settlements_database_id ON settlements(database_id);
	CREATE INDEX IF NOT EXISTS idx_merchant_mappings_database_id ON merchant_mappings(database_id);
	`

	if _, err = db.Exec(schema); err != nil {
		return fmt.Errorf("failed to create schema: %w", err)
	}

	// Migrate existing installs: add columns introduced after their initial table creation.
	// SQLite has no "ADD COLUMN IF NOT EXISTS", so ignore the "duplicate column" error.
	if _, err = db.Exec(`ALTER TABLE database_settings ADD COLUMN default_split_person TEXT NOT NULL DEFAULT ''`); err != nil {
		if !strings.Contains(err.Error(), "duplicate column name") {
			return fmt.Errorf("failed to migrate database_settings: %w", err)
		}
	}

	for _, column := range []string{"owner_name", "debit_column", "credit_column"} {
		if _, err = db.Exec("ALTER TABLE templates ADD COLUMN " + column + " TEXT NOT NULL DEFAULT ''"); err != nil {
			if !strings.Contains(err.Error(), "duplicate column name") {
				return fmt.Errorf("failed to migrate templates: %w", err)
			}
		}
	}

	return nil
}

// CloseDB closes the database connection
func CloseDB() {
	if db != nil {
		db.Close()
	}
}

// CreateDatabase creates a new database record
func CreateDatabase(name string) (*Database, error) {
	database := &Database{
		ID:           uuid.New().String(),
		Name:         name,
		CreatedAt:    time.Now(),
		LastModified: time.Now(),
	}

	query := `
		INSERT INTO databases (id, name, created_at, last_modified)
		VALUES (?, ?, ?, ?)
	`

	_, err := db.Exec(query, database.ID, database.Name, database.CreatedAt, database.LastModified)
	if err != nil {
		return nil, fmt.Errorf("failed to create database: %w", err)
	}

	return database, nil
}

// GetAllDatabases retrieves all databases
func GetAllDatabases() ([]*Database, error) {
	query := `
		SELECT id, name, created_at, last_modified
		FROM databases
		ORDER BY created_at DESC
	`

	rows, err := db.Query(query)
	if err != nil {
		return nil, fmt.Errorf("failed to query databases: %w", err)
	}
	defer rows.Close()

	databases := make([]*Database, 0)
	for rows.Next() {
		var d Database
		if err := rows.Scan(&d.ID, &d.Name, &d.CreatedAt, &d.LastModified); err != nil {
			return nil, fmt.Errorf("failed to scan database: %w", err)
		}
		databases = append(databases, &d)
	}

	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating databases: %w", err)
	}

	return databases, nil
}

// GetDatabase retrieves a database by ID
func GetDatabase(id string) (*Database, error) {
	query := `
		SELECT id, name, created_at, last_modified
		FROM databases
		WHERE id = ?
	`

	var d Database
	err := db.QueryRow(query, id).Scan(&d.ID, &d.Name, &d.CreatedAt, &d.LastModified)
	if err == sql.ErrNoRows {
		return nil, fmt.Errorf("database not found")
	}
	if err != nil {
		return nil, fmt.Errorf("failed to get database: %w", err)
	}

	return &d, nil
}

// DeleteDatabase deletes a database and all related data
func DeleteDatabase(id string) error {
	query := `DELETE FROM databases WHERE id = ?`

	result, err := db.Exec(query, id)
	if err != nil {
		return fmt.Errorf("failed to delete database: %w", err)
	}

	rows, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}

	if rows == 0 {
		return fmt.Errorf("database not found")
	}

	return nil
}

// UpdateDatabaseTimestamp updates the last_modified timestamp
func UpdateDatabaseTimestamp(id string) error {
	query := `UPDATE databases SET last_modified = ? WHERE id = ?`

	_, err := db.Exec(query, time.Now(), id)
	if err != nil {
		return fmt.Errorf("failed to update database timestamp: %w", err)
	}

	return nil
}

// ==================== Category Operations ====================

// CreateCategory creates a new category
func CreateCategory(databaseID string, category *Category) (*Category, error) {
	category.ID = uuid.New().String()
	category.DatabaseID = databaseID
	category.CreatedAt = time.Now()

	query := `
		INSERT INTO categories (id, database_id, name, color, emoji, created_at)
		VALUES (?, ?, ?, ?, ?, ?)
	`

	_, err := db.Exec(query, category.ID, category.DatabaseID, category.Name, category.Color, category.Emoji, category.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("failed to create category: %w", err)
	}

	// Update database timestamp
	UpdateDatabaseTimestamp(databaseID)

	return category, nil
}

// GetCategories retrieves all categories for a database
func GetCategories(databaseID string) ([]*Category, error) {
	query := `
		SELECT id, database_id, name, color, emoji, created_at
		FROM categories
		WHERE database_id = ?
		ORDER BY created_at ASC
	`

	rows, err := db.Query(query, databaseID)
	if err != nil {
		return nil, fmt.Errorf("failed to query categories: %w", err)
	}
	defer rows.Close()

	categories := make([]*Category, 0)
	for rows.Next() {
		var c Category
		if err := rows.Scan(&c.ID, &c.DatabaseID, &c.Name, &c.Color, &c.Emoji, &c.CreatedAt); err != nil {
			return nil, fmt.Errorf("failed to scan category: %w", err)
		}
		categories = append(categories, &c)
	}

	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating categories: %w", err)
	}

	return categories, nil
}

// GetCategory retrieves a category by ID
func GetCategory(databaseID, categoryID string) (*Category, error) {
	query := `
		SELECT id, database_id, name, color, emoji, created_at
		FROM categories
		WHERE id = ? AND database_id = ?
	`

	var c Category
	err := db.QueryRow(query, categoryID, databaseID).Scan(&c.ID, &c.DatabaseID, &c.Name, &c.Color, &c.Emoji, &c.CreatedAt)
	if err == sql.ErrNoRows {
		return nil, fmt.Errorf("category not found")
	}
	if err != nil {
		return nil, fmt.Errorf("failed to get category: %w", err)
	}

	return &c, nil
}

// UpdateCategory updates a category's name, color, and emoji
func UpdateCategory(databaseID, categoryID string, category *Category) (*Category, error) {
	query := `UPDATE categories SET name = ?, color = ?, emoji = ? WHERE id = ? AND database_id = ?`
	result, err := db.Exec(query, category.Name, category.Color, category.Emoji, categoryID, databaseID)
	if err != nil {
		return nil, fmt.Errorf("failed to update category: %w", err)
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return nil, fmt.Errorf("failed to get rows affected: %w", err)
	}
	if rows == 0 {
		return nil, fmt.Errorf("category not found")
	}
	UpdateDatabaseTimestamp(databaseID)
	return GetCategory(databaseID, categoryID)
}

// DeleteCategory deletes a category and nulls out its references in transactions
func DeleteCategory(databaseID, categoryID string) error {
	_, err := db.Exec(`UPDATE transactions SET category_id = NULL WHERE category_id = ? AND database_id = ?`, categoryID, databaseID)
	if err != nil {
		return fmt.Errorf("failed to clear category from transactions: %w", err)
	}

	query := `DELETE FROM categories WHERE id = ? AND database_id = ?`

	result, err := db.Exec(query, categoryID, databaseID)
	if err != nil {
		return fmt.Errorf("failed to delete category: %w", err)
	}

	rows, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}

	if rows == 0 {
		return fmt.Errorf("category not found")
	}

	// Update database timestamp
	UpdateDatabaseTimestamp(databaseID)

	return nil
}

// GetCategoryUsageCount returns the number of transactions using a category
func GetCategoryUsageCount(databaseID, categoryID string) (int, error) {
	query := `SELECT COUNT(*) FROM transactions WHERE database_id = ? AND category_id = ?`

	var count int
	err := db.QueryRow(query, databaseID, categoryID).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("failed to get category usage count: %w", err)
	}

	return count, nil
}

// ==================== Template Operations ====================

// Template represents a CSV import template
type Template struct {
	ID             string    `json:"id"`
	DatabaseID     string    `json:"databaseId,omitempty"`
	Name           string    `json:"name"`
	DateColumn     string    `json:"dateColumn"`
	MerchantColumn string    `json:"merchantColumn"`
	AmountColumn   string    `json:"amountColumn"`
	DebitColumn    string    `json:"debitColumn"`
	CreditColumn   string    `json:"creditColumn"`
	DateFormat     string    `json:"dateFormat"`
	DebitSign      string    `json:"debitSign"` // "negative" or "positive"
	OwnerName      string    `json:"ownerName"` // overrides the database's owner name (the 100% auto split) for transactions imported with this template
	CreatedAt      time.Time `json:"createdAt"`
}

// CreateTemplate creates a new CSV import template
func CreateTemplate(databaseID string, template *Template) (*Template, error) {
	template.ID = uuid.New().String()
	template.DatabaseID = databaseID
	template.CreatedAt = time.Now()

	if template.DebitSign == "" {
		template.DebitSign = "positive"
	}

	query := `
		INSERT INTO templates (id, database_id, name, date_column, merchant_column, amount_column, debit_column, credit_column, date_format, debit_sign, owner_name, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`

	_, err := db.Exec(query,
		template.ID,
		template.DatabaseID,
		template.Name,
		template.DateColumn,
		template.MerchantColumn,
		template.AmountColumn,
		template.DebitColumn,
		template.CreditColumn,
		template.DateFormat,
		template.DebitSign,
		template.OwnerName,
		template.CreatedAt,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to create template: %w", err)
	}

	UpdateDatabaseTimestamp(databaseID)
	return template, nil
}

// GetTemplates retrieves all templates for a database
func GetTemplates(databaseID string) ([]*Template, error) {
	query := `
		SELECT id, database_id, name, date_column, merchant_column, amount_column, debit_column, credit_column, date_format, debit_sign, owner_name, created_at
		FROM templates
		WHERE database_id = ?
		ORDER BY created_at ASC
	`

	rows, err := db.Query(query, databaseID)
	if err != nil {
		return nil, fmt.Errorf("failed to query templates: %w", err)
	}
	defer rows.Close()

	templates := make([]*Template, 0)
	for rows.Next() {
		var t Template
		if err := rows.Scan(&t.ID, &t.DatabaseID, &t.Name, &t.DateColumn, &t.MerchantColumn, &t.AmountColumn, &t.DebitColumn, &t.CreditColumn, &t.DateFormat, &t.DebitSign, &t.OwnerName, &t.CreatedAt); err != nil {
			return nil, fmt.Errorf("failed to scan template: %w", err)
		}
		templates = append(templates, &t)
	}

	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating templates: %w", err)
	}

	return templates, nil
}

// GetTemplate retrieves a template by ID
func GetTemplate(databaseID, templateID string) (*Template, error) {
	query := `
		SELECT id, database_id, name, date_column, merchant_column, amount_column, debit_column, credit_column, date_format, debit_sign, owner_name, created_at
		FROM templates
		WHERE id = ? AND database_id = ?
	`

	var t Template
	err := db.QueryRow(query, templateID, databaseID).Scan(
		&t.ID, &t.DatabaseID, &t.Name, &t.DateColumn, &t.MerchantColumn, &t.AmountColumn, &t.DebitColumn, &t.CreditColumn, &t.DateFormat, &t.DebitSign, &t.OwnerName, &t.CreatedAt,
	)
	if err == sql.ErrNoRows {
		return nil, fmt.Errorf("template not found")
	}
	if err != nil {
		return nil, fmt.Errorf("failed to get template: %w", err)
	}

	return &t, nil
}

// UpdateTemplate updates an existing template and cascades name changes to transaction sources
func UpdateTemplate(databaseID string, template *Template) error {
	// Fetch current name before updating so we can cascade a rename
	existing, err := GetTemplate(databaseID, template.ID)
	if err != nil {
		return err
	}

	result, err := db.Exec(`
		UPDATE templates
		SET name = ?, date_column = ?, merchant_column = ?, amount_column = ?, debit_column = ?, credit_column = ?, date_format = ?, debit_sign = ?, owner_name = ?
		WHERE id = ? AND database_id = ?
	`,
		template.Name,
		template.DateColumn,
		template.MerchantColumn,
		template.AmountColumn,
		template.DebitColumn,
		template.CreditColumn,
		template.DateFormat,
		template.DebitSign,
		template.OwnerName,
		template.ID,
		databaseID,
	)
	if err != nil {
		return fmt.Errorf("failed to update template: %w", err)
	}

	rows, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}

	if rows == 0 {
		return fmt.Errorf("template not found")
	}

	// Cascade name change to all transactions imported with this template
	if existing.Name != template.Name {
		if _, err := db.Exec(
			`UPDATE transactions SET source = ? WHERE database_id = ? AND source = ?`,
			template.Name, databaseID, existing.Name,
		); err != nil {
			return fmt.Errorf("failed to cascade template rename to transactions: %w", err)
		}
	}

	UpdateDatabaseTimestamp(databaseID)
	return nil
}

// DeleteTemplate deletes a template
func DeleteTemplate(databaseID, templateID string) error {
	query := `DELETE FROM templates WHERE id = ? AND database_id = ?`

	result, err := db.Exec(query, templateID, databaseID)
	if err != nil {
		return fmt.Errorf("failed to delete template: %w", err)
	}

	rows, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}

	if rows == 0 {
		return fmt.Errorf("template not found")
	}

	UpdateDatabaseTimestamp(databaseID)
	return nil
}

// ==================== Transaction Operations ====================

// CreateTransaction creates a new transaction
func CreateTransaction(databaseID string, transaction *Transaction) (*Transaction, error) {
	transaction.ID = uuid.New().String()
	transaction.DatabaseID = databaseID
	transaction.ImportedAt = time.Now()

	query := `
		INSERT INTO transactions (id, database_id, date, merchant, original_merchant, amount, category_id, splits, reviewed, imported_at, notes, source, possible_duplicate)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`

	_, err := db.Exec(query,
		transaction.ID,
		transaction.DatabaseID,
		transaction.Date,
		transaction.Merchant,
		transaction.OriginalMerchant,
		transaction.Amount,
		transaction.CategoryID,
		transaction.Splits,
		transaction.Reviewed,
		transaction.ImportedAt,
		transaction.Notes,
		transaction.Source,
		transaction.PossibleDuplicate,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to create transaction: %w", err)
	}

	// Update database timestamp
	UpdateDatabaseTimestamp(databaseID)

	return transaction, nil
}

// GetTransactions retrieves all transactions for a database
func GetTransactions(databaseID string) ([]*Transaction, error) {
	query := `
		SELECT id, database_id, date, merchant, original_merchant, amount, category_id, splits, reviewed, imported_at, notes, source, possible_duplicate
		FROM transactions
		WHERE database_id = ?
		ORDER BY date DESC, imported_at DESC
	`

	rows, err := db.Query(query, databaseID)
	if err != nil {
		return nil, fmt.Errorf("failed to query transactions: %w", err)
	}
	defer rows.Close()

	transactions := make([]*Transaction, 0)
	for rows.Next() {
		var t Transaction
		var categoryID sql.NullString
		var splits sql.NullString
		var notes sql.NullString
		var source sql.NullString

		if err := rows.Scan(
			&t.ID,
			&t.DatabaseID,
			&t.Date,
			&t.Merchant,
			&t.OriginalMerchant,
			&t.Amount,
			&categoryID,
			&splits,
			&t.Reviewed,
			&t.ImportedAt,
			&notes,
			&source,
			&t.PossibleDuplicate,
		); err != nil {
			return nil, fmt.Errorf("failed to scan transaction: %w", err)
		}

		if categoryID.Valid {
			t.CategoryID = &categoryID.String
		}
		if splits.Valid {
			t.Splits = splits.String
		}
		if notes.Valid {
			t.Notes = notes.String
		}
		if source.Valid {
			t.Source = source.String
		}

		transactions = append(transactions, &t)
	}

	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating transactions: %w", err)
	}

	return transactions, nil
}

// GetTransactionFingerprints returns a set of "date|originalMerchant|amount" keys for all existing
// transactions in a database, used for de-duplication during import.
func GetTransactionFingerprints(databaseID string) (map[string]bool, error) {
	query := `SELECT date, original_merchant, amount FROM transactions WHERE database_id = ?`
	rows, err := db.Query(query, databaseID)
	if err != nil {
		return nil, fmt.Errorf("failed to query fingerprints: %w", err)
	}
	defer rows.Close()

	fingerprints := make(map[string]bool)
	for rows.Next() {
		var date, originalMerchant string
		var amount float64
		if err := rows.Scan(&date, &originalMerchant, &amount); err != nil {
			return nil, fmt.Errorf("failed to scan fingerprint: %w", err)
		}
		key := fmt.Sprintf("%s|%s|%.2f", date, originalMerchant, amount)
		fingerprints[key] = true
	}
	return fingerprints, rows.Err()
}

// GetTransactionsForExport retrieves reviewed transactions for a database, optionally filtered by date range.
func GetTransactionsForExport(databaseID, startDate, endDate string) ([]*Transaction, error) {
	query := `
		SELECT id, database_id, date, merchant, amount, category_id, splits, notes, source
		FROM transactions
		WHERE database_id = ? AND reviewed = 1
	`
	args := []interface{}{databaseID}

	if startDate != "" {
		query += " AND date >= ?"
		args = append(args, startDate)
	}
	if endDate != "" {
		query += " AND date <= ?"
		args = append(args, endDate)
	}
	query += " ORDER BY date DESC, imported_at DESC"

	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to query transactions for export: %w", err)
	}
	defer rows.Close()

	transactions := make([]*Transaction, 0)
	for rows.Next() {
		var t Transaction
		var categoryID sql.NullString
		var splits sql.NullString
		var notes sql.NullString
		var source sql.NullString

		if err := rows.Scan(
			&t.ID,
			&t.DatabaseID,
			&t.Date,
			&t.Merchant,
			&t.Amount,
			&categoryID,
			&splits,
			&notes,
			&source,
		); err != nil {
			return nil, fmt.Errorf("failed to scan transaction: %w", err)
		}

		if categoryID.Valid {
			t.CategoryID = &categoryID.String
		}
		if splits.Valid {
			t.Splits = splits.String
		}
		if notes.Valid {
			t.Notes = notes.String
		}
		if source.Valid {
			t.Source = source.String
		}

		transactions = append(transactions, &t)
	}

	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating transactions: %w", err)
	}

	return transactions, nil
}

// GetTransaction retrieves a transaction by ID
func GetTransaction(databaseID, transactionID string) (*Transaction, error) {
	query := `
		SELECT id, database_id, date, merchant, original_merchant, amount, category_id, splits, reviewed, imported_at, notes, source
		FROM transactions
		WHERE id = ? AND database_id = ?
	`

	var t Transaction
	var categoryID sql.NullString
	var splits sql.NullString
	var notes sql.NullString
	var source sql.NullString

	err := db.QueryRow(query, transactionID, databaseID).Scan(
		&t.ID,
		&t.DatabaseID,
		&t.Date,
		&t.Merchant,
		&t.OriginalMerchant,
		&t.Amount,
		&categoryID,
		&splits,
		&t.Reviewed,
		&t.ImportedAt,
		&notes,
		&source,
	)
	if err == sql.ErrNoRows {
		return nil, fmt.Errorf("transaction not found")
	}
	if err != nil {
		return nil, fmt.Errorf("failed to get transaction: %w", err)
	}

	if categoryID.Valid {
		t.CategoryID = &categoryID.String
	}
	if splits.Valid {
		t.Splits = splits.String
	}
	if notes.Valid {
		t.Notes = notes.String
	}
	if source.Valid {
		t.Source = source.String
	}

	return &t, nil
}

// UpdateTransaction updates an existing transaction
func UpdateTransaction(databaseID string, transaction *Transaction) (*Transaction, error) {
	query := `
		UPDATE transactions
		SET date = ?, merchant = ?, original_merchant = ?, amount = ?, category_id = ?, splits = ?, reviewed = ?, notes = ?
		WHERE id = ? AND database_id = ?
	`

	result, err := db.Exec(query,
		transaction.Date,
		transaction.Merchant,
		transaction.OriginalMerchant,
		transaction.Amount,
		transaction.CategoryID,
		transaction.Splits,
		transaction.Reviewed,
		transaction.Notes,
		transaction.ID,
		databaseID,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to update transaction: %w", err)
	}

	rows, err := result.RowsAffected()
	if err != nil {
		return nil, fmt.Errorf("failed to get rows affected: %w", err)
	}

	if rows == 0 {
		return nil, fmt.Errorf("transaction not found")
	}

	// Update database timestamp
	UpdateDatabaseTimestamp(databaseID)

	return transaction, nil
}

// ==================== Settings Operations ====================

// DatabaseSettings holds per-database user settings
type DatabaseSettings struct {
	DatabaseID         string `json:"databaseId,omitempty"`
	OwnerName          string `json:"ownerName"`
	DefaultSplitPerson string `json:"defaultSplitPerson"`
}

// GetSettings retrieves settings for a database, returning defaults if none exist
func GetSettings(databaseID string) (*DatabaseSettings, error) {
	query := `SELECT database_id, owner_name, default_split_person FROM database_settings WHERE database_id = ?`

	var s DatabaseSettings
	err := db.QueryRow(query, databaseID).Scan(&s.DatabaseID, &s.OwnerName, &s.DefaultSplitPerson)
	if err == sql.ErrNoRows {
		// Return defaults if no settings row yet
		return &DatabaseSettings{DatabaseID: databaseID, OwnerName: "", DefaultSplitPerson: ""}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("failed to get settings: %w", err)
	}
	return &s, nil
}

// UpsertSettings creates or updates settings for a database
func UpsertSettings(databaseID string, settings *DatabaseSettings) (*DatabaseSettings, error) {
	query := `
		INSERT INTO database_settings (database_id, owner_name, default_split_person)
		VALUES (?, ?, ?)
		ON CONFLICT(database_id) DO UPDATE SET owner_name = excluded.owner_name, default_split_person = excluded.default_split_person
	`
	_, err := db.Exec(query, databaseID, settings.OwnerName, settings.DefaultSplitPerson)
	if err != nil {
		return nil, fmt.Errorf("failed to upsert settings: %w", err)
	}
	settings.DatabaseID = databaseID
	return settings, nil
}

// DeleteTransaction deletes a transaction
func DeleteTransaction(databaseID, transactionID string) error {
	query := `DELETE FROM transactions WHERE id = ? AND database_id = ?`

	result, err := db.Exec(query, transactionID, databaseID)
	if err != nil {
		return fmt.Errorf("failed to delete transaction: %w", err)
	}

	rows, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}

	if rows == 0 {
		return fmt.Errorf("transaction not found")
	}

	// Update database timestamp
	UpdateDatabaseTimestamp(databaseID)

	return nil
}

// ==================== Settlement Operations ====================

// Settlement represents a record of one person paying another to settle a split-cost debt
type Settlement struct {
	ID         string    `json:"id"`
	DatabaseID string    `json:"databaseId,omitempty"`
	FromPerson string    `json:"fromPerson"`
	ToPerson   string    `json:"toPerson"`
	Amount     float64   `json:"amount"`
	Date       string    `json:"date"` // YYYY-MM-DD format
	Notes      string    `json:"notes,omitempty"`
	CreatedAt  time.Time `json:"createdAt"`
}

// CreateSettlement creates a new settlement record
func CreateSettlement(databaseID string, settlement *Settlement) (*Settlement, error) {
	settlement.ID = uuid.New().String()
	settlement.DatabaseID = databaseID
	settlement.CreatedAt = time.Now()

	query := `
		INSERT INTO settlements (id, database_id, from_person, to_person, amount, date, notes, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
	`

	_, err := db.Exec(query,
		settlement.ID,
		settlement.DatabaseID,
		settlement.FromPerson,
		settlement.ToPerson,
		settlement.Amount,
		settlement.Date,
		settlement.Notes,
		settlement.CreatedAt,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to create settlement: %w", err)
	}

	UpdateDatabaseTimestamp(databaseID)
	return settlement, nil
}

// GetSettlements retrieves all settlements for a database, most recent first
func GetSettlements(databaseID string) ([]*Settlement, error) {
	query := `
		SELECT id, database_id, from_person, to_person, amount, date, notes, created_at
		FROM settlements
		WHERE database_id = ?
		ORDER BY date DESC, created_at DESC
	`

	rows, err := db.Query(query, databaseID)
	if err != nil {
		return nil, fmt.Errorf("failed to query settlements: %w", err)
	}
	defer rows.Close()

	settlements := make([]*Settlement, 0)
	for rows.Next() {
		var s Settlement
		var notes sql.NullString
		if err := rows.Scan(&s.ID, &s.DatabaseID, &s.FromPerson, &s.ToPerson, &s.Amount, &s.Date, &notes, &s.CreatedAt); err != nil {
			return nil, fmt.Errorf("failed to scan settlement: %w", err)
		}
		s.Notes = notes.String
		settlements = append(settlements, &s)
	}

	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("error iterating settlements: %w", err)
	}

	return settlements, nil
}

// DeleteSettlement deletes a settlement
func DeleteSettlement(databaseID, settlementID string) error {
	query := `DELETE FROM settlements WHERE id = ? AND database_id = ?`

	result, err := db.Exec(query, settlementID, databaseID)
	if err != nil {
		return fmt.Errorf("failed to delete settlement: %w", err)
	}

	rows, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("failed to get rows affected: %w", err)
	}

	if rows == 0 {
		return fmt.Errorf("settlement not found")
	}

	UpdateDatabaseTimestamp(databaseID)
	return nil
}
