import React, {useState} from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {authTheme as t} from './authTheme';

export function AuthScreen({children}) {
  return (
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView
        style={s.keyboard}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={s.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={s.content}>{children}</View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function AuthHeader({eyebrow, title, description, children}) {
  return (
    <View style={s.header}>
      <Text style={s.brand}>3gf</Text>
      {!!eyebrow && <Text style={s.eyebrow}>{eyebrow}</Text>}
      {!!title && <Text style={s.headerTitle}>{title}</Text>}
      {!!description && <Text style={s.description}>{description}</Text>}
      {children}
    </View>
  );
}

export function AuthCard({title, children}) {
  return (
    <View style={s.card}>
      {!!title && <Text style={s.cardTitle}>{title}</Text>}
      {children}
    </View>
  );
}

export function AuthField({label, error, onFocus, onBlur, style, ...inputProps}) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        {...inputProps}
        accessibilityLabel={label}
        accessibilityHint={error ? `Błąd: ${error}` : undefined}
        onFocus={event => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={event => {
          setFocused(false);
          onBlur?.(event);
        }}
        placeholderTextColor={t.color.muted}
        selectionColor={t.color.focus}
        style={[s.input, focused && s.inputFocused, error && s.inputError, style]}
      />
      {!!error && (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          style={s.fieldError}
        >
          {error}
        </Text>
      )}
    </View>
  );
}

export function AuthButton({children, onPress, disabled = false, busy = false, variant = 'primary'}) {
  const secondary = variant === 'secondary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{disabled, busy}}
      disabled={disabled}
      onPress={onPress}
      style={({pressed, focused}) => [
        s.button,
        secondary ? s.buttonSecondary : s.buttonPrimary,
        focused && s.buttonFocused,
        pressed && !disabled && (secondary ? s.buttonSecondaryPressed : s.buttonPrimaryPressed),
        disabled && s.buttonDisabled,
      ]}
    >
      {({focused}) => (
        <Text style={[s.buttonText, secondary && s.buttonTextSecondary, focused && s.focusText]}>
          {children}
        </Text>
      )}
    </Pressable>
  );
}

export function AuthMessage({children, tone = 'error'}) {
  if (!children) return null;
  const success = tone === 'success';
  const info = tone === 'info';
  return (
    <View
      accessibilityRole={tone === 'error' ? 'alert' : 'text'}
      accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'}
      style={[
        s.message,
        success ? s.messageSuccess : info ? s.messageInfo : s.messageError,
      ]}
    >
      <Text style={s.messageMark}>{success ? '✓' : info ? 'i' : '!'}</Text>
      <Text style={s.messageText}>{children}</Text>
    </View>
  );
}

export function AuthCaption({children}) {
  return <Text style={s.caption}>{children}</Text>;
}

const s = StyleSheet.create({
  screen: {flex: 1, backgroundColor: t.color.canvas},
  keyboard: {flex: 1},
  scrollContent: {flexGrow: 1, justifyContent: 'center', padding: t.space.lg},
  content: {width: '100%', maxWidth: 480, alignSelf: 'center'},
  header: {
    backgroundColor: t.color.surfaceRaised,
    borderWidth: 1,
    borderColor: t.color.border,
    borderRadius: t.radius.card,
    padding: t.space.xl,
    marginBottom: t.space.md,
  },
  brand: {color: t.color.text, fontSize: t.type.brand, fontWeight: '900', letterSpacing: 1},
  eyebrow: {color: t.color.focus, fontSize: t.type.caption, fontWeight: '900', marginTop: t.space.xs},
  headerTitle: {color: t.color.text, fontSize: t.type.title, fontWeight: '900', marginTop: t.space.sm},
  description: {color: t.color.muted, fontSize: t.type.body, lineHeight: 22, marginTop: t.space.md},
  card: {
    backgroundColor: t.color.surface,
    borderWidth: 1,
    borderColor: t.color.border,
    borderRadius: t.radius.card,
    padding: t.space.lg,
    marginBottom: t.space.md,
  },
  cardTitle: {color: t.color.text, fontSize: t.type.title, fontWeight: '900', marginBottom: t.space.md},
  field: {marginBottom: t.space.md},
  label: {color: t.color.text, fontSize: t.type.body, fontWeight: '800', marginBottom: t.space.sm},
  input: {
    minHeight: t.control.minHeight,
    borderWidth: 1,
    borderColor: t.color.border,
    borderRadius: t.radius.control,
    backgroundColor: t.color.canvas,
    color: t.color.text,
    paddingHorizontal: t.control.horizontalPadding,
    fontSize: t.type.body,
  },
  inputFocused: {
    borderColor: t.color.focus,
    borderWidth: 2,
    shadowColor: t.color.focus,
    shadowOpacity: 0.3,
    shadowRadius: 5,
    elevation: 3,
  },
  inputError: {borderColor: t.color.errorText},
  fieldError: {color: t.color.errorText, fontSize: t.type.caption, lineHeight: 19, marginTop: t.space.xs},
  button: {
    minHeight: t.control.touchTarget,
    borderRadius: t.radius.control,
    paddingHorizontal: t.control.horizontalPadding,
    paddingVertical: t.space.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: t.space.sm,
    borderWidth: 1,
  },
  buttonPrimary: {backgroundColor: t.color.primary, borderColor: t.color.primary},
  buttonSecondary: {backgroundColor: t.color.secondary, borderColor: t.color.border},
  buttonPrimaryPressed: {backgroundColor: t.color.primaryPressed},
  buttonSecondaryPressed: {backgroundColor: t.color.surfaceRaised},
  buttonFocused: {borderColor: t.color.focus, borderWidth: 2},
  buttonDisabled: {opacity: 0.58},
  buttonText: {color: t.color.text, fontSize: t.type.caption, fontWeight: '900', textAlign: 'center'},
  buttonTextSecondary: {color: t.color.text},
  focusText: {textDecorationLine: 'underline'},
  message: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: t.radius.control,
    padding: t.space.md,
    marginTop: t.space.md,
    gap: t.space.sm,
  },
  messageError: {backgroundColor: t.color.errorSurface},
  messageSuccess: {backgroundColor: t.color.successSurface},
  messageInfo: {backgroundColor: t.color.infoSurface},
  messageMark: {color: t.color.text, fontSize: t.type.body, fontWeight: '900'},
  messageText: {color: t.color.text, fontSize: t.type.body, lineHeight: 21, flex: 1},
  caption: {color: t.color.muted, fontSize: t.type.caption, lineHeight: 19, textAlign: 'center', marginTop: t.space.sm},
});
