import { useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';
import { colors } from '../../shared/theme';
import { formatExpenseAmountInput } from './expense_amount';

/** Keep keystrokes local; the picker reads the latest raw value on confirmation. */
export function ExpenseAmountInput({ amount, label, onAmount }: {
  amount: string; label: string; onAmount: (value: string) => void;
}) {
  const [display, setDisplay] = useState(() => formatExpenseAmountInput(amount));
  return <TextInput accessibilityLabel={label} keyboardType="decimal-pad" selectTextOnFocus
    value={display} onChangeText={(value) => {
      const raw = value.replace(/,/g, '');
      setDisplay(formatExpenseAmountInput(raw));
      onAmount(raw);
    }} placeholder="0.00" placeholderTextColor={colors.faint} style={styles.amount} />;
}

const styles = StyleSheet.create({
  amount: { flex: 1, minWidth: 0, minHeight: 46, paddingHorizontal: 8, color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 15, textAlign: 'right' },
});
