import React from 'react';
import {ChevronLeft} from 'lucide-react';

export default function BackButton({label, disabled, onClick}) {
 return <button type="button" className="back-button" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
  <ChevronLeft size={20} aria-hidden="true"/>
 </button>;
}
