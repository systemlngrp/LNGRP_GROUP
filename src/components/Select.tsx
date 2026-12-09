import React from 'react';
import ReactSelect, { ActionMeta, SingleValue } from 'react-select';

import { Plus } from 'lucide-react';

interface OptionType {
  value: string;
  label: string;
  searchText?: string;
}

interface SelectProps {
  options: OptionType[];
  value: string;
  onChange: (val: string) => void;
  onAdd?: () => void;
  placeholder?: string;
  id?: string;
  required?: boolean;
  disabled?: boolean;
  compact?: boolean;
  wrapLabels?: boolean;
  minimal?: boolean;
  noOptionsMessage?: string;
  /** Called with the typed search text (e.g. to offer a "use what I typed" option). */
  onInputChange?: (text: string) => void;
  /** Background of the box when enabled (default white), e.g. yellow for editable fields. */
  background?: string;
}

export function Select({ options, value, onChange, onAdd, placeholder = "Select...", id, required, disabled, compact = false, wrapLabels = false, minimal = false, noOptionsMessage = "No items found", onInputChange, background }: SelectProps) {
  const selectedOption = options.find(opt => opt.value === value) || null;

  const handleChange = (newValue: SingleValue<OptionType>, actionMeta: ActionMeta<OptionType>) => {
    if (newValue) {
      onChange(newValue.value);
    } else {
      onChange("");
    }
  };

  return (
    <div className={`grid w-full min-w-0 items-start gap-2 ${onAdd ? "grid-cols-[minmax(0,1fr)_42px]" : "grid-cols-1"}`}>
      <div className="min-w-0">
        <ReactSelect
          inputId={id}
          value={selectedOption}
          onChange={handleChange}
          options={options}
          filterOption={(candidate, inputValue) => {
            const query = inputValue.trim().toLowerCase();
            if (!query) return true;
            const option = candidate.data as OptionType;
            const haystack = `${option.searchText || option.label}`.toLowerCase();
            return haystack.includes(query);
          }}
          getOptionLabel={(option: OptionType) => option.label}
          getOptionValue={(option: OptionType) => option.value}
          noOptionsMessage={() => noOptionsMessage}
          onInputChange={onInputChange ? (text, meta) => { if (meta.action === "input-change" || meta.action === "menu-close") onInputChange(meta.action === "menu-close" ? "" : text); } : undefined}
          isClearable
          isSearchable
          isDisabled={disabled}
          placeholder={placeholder}
          required={required}
          menuPortalTarget={typeof document !== 'undefined' ? document.body : null}
          menuPosition="fixed"
          menuPlacement="auto"
          styles={{
            control: (base, state) => ({
              ...base,
              borderWidth: minimal ? '0px' : '2px',
              borderColor: minimal ? 'transparent' : state.isFocused ? '#4f46e5' : '#000000',
              boxShadow: minimal ? 'none' : state.isFocused ? '0 0 0 1px #4f46e5' : 'none',
              '&:hover': {
                borderColor: minimal ? 'transparent' : state.isFocused ? '#4f46e5' : '#000000'
              },
              padding: compact ? '0px' : '2px',
              borderRadius: '0.25rem',
              color: '#000000',
              backgroundColor: state.isDisabled ? '#e5e7eb' : (background || '#ffffff'),
              minHeight: minimal ? '27px' : compact ? '34px' : '42px',
              height: wrapLabels ? 'auto' : base.height
            }),
            valueContainer: (base) => ({
              ...base,
              textAlign: minimal ? 'left' : base.textAlign,
              justifyContent: minimal ? 'flex-start' : base.justifyContent,
              alignItems: wrapLabels ? 'flex-start' : base.alignItems,
              flexWrap: wrapLabels ? 'wrap' : base.flexWrap,
              paddingTop: wrapLabels ? '3px' : base.paddingTop,
              paddingBottom: wrapLabels ? '3px' : base.paddingBottom
            }),
            option: (base, state) => ({
              ...base,
              backgroundColor: state.isSelected ? '#4f46e5' : state.isFocused ? '#f0f0ff' : 'white',
              color: state.isSelected ? 'white' : 'black',
              fontSize: minimal ? '14px' : compact ? '12px' : '14px',
              fontWeight: state.isSelected ? '700' : '500',
              padding: compact ? '7px 9px' : '10px 12px',
              cursor: 'pointer',
              whiteSpace: wrapLabels ? 'normal' : base.whiteSpace,
              overflowWrap: wrapLabels ? 'anywhere' : base.overflowWrap
            }),
            menu: (base) => ({
              ...base,
              zIndex: 9999,
              border: '2px solid black',
              boxShadow: '4px 4px 0px 0px rgba(0,0,0,1)'
            }),
            menuPortal: (base) => ({
              ...base,
              zIndex: 9999
            }),
            singleValue: (base) => ({
              ...base,
              textAlign: minimal ? 'left' : base.textAlign,
              marginLeft: minimal ? 0 : base.marginLeft,
              color: '#000000',
              fontWeight: '700',
              fontSize: minimal ? '14px' : compact ? '12px' : '14px',
              whiteSpace: wrapLabels ? 'normal' : base.whiteSpace,
              overflow: wrapLabels ? 'visible' : base.overflow,
              textOverflow: wrapLabels ? 'clip' : base.textOverflow,
              overflowWrap: wrapLabels ? 'anywhere' : base.overflowWrap,
              lineHeight: wrapLabels ? '1.15' : base.lineHeight
            }),
            placeholder: (base) => ({
              ...base,
              color: '#64748b',
              fontSize: minimal ? '14px' : compact ? '12px' : '14px',
              fontWeight: '600'
            }),
            input: (base) => ({
              ...base,
              textAlign: minimal ? 'left' : base.textAlign,
              color: '#000000'
            })
          }}
        />
      </div>
      {onAdd ? (
        <button
          type="button"
          onClick={onAdd}
          title="Add New"
          className="mt-[2px] flex h-[42px] w-[42px] items-center justify-center rounded border-2 border-indigo-700 bg-indigo-600 text-white shadow transition hover:bg-indigo-700"
        >
          <Plus size={18} strokeWidth={3} />
        </button>
      ) : null}
    </div>
  );
}
