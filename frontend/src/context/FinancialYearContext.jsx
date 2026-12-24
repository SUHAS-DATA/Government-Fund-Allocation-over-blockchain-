import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import API from '../services/api';
import { useRealtimeSync } from './RealtimeContext';

const FinancialYearContext = createContext(null);

export const FinancialYearProvider = ({ children }) => {
  const [selectedFY, setSelectedFYState] = useState(() => {
    return localStorage.getItem('selected_fy') || '';
  });

  const [financialYears, setFinancialYears] = useState([]);

  const [isLoading, setIsLoading] = useState(false);
  const lastActiveFYRef = useRef('');

  const fetchFinancialYears = async (forceSwitchToActive = false) => {
    try {
      setIsLoading(true);
      const res = await API.get('/public/financial-years');
      if (res && res.success && Array.isArray(res.financial_years)) {
        if (res.financial_years.length > 0) {
          setFinancialYears(res.financial_years);
          const activeItem = res.financial_years.find((f) => f.is_current || f.status === 'ACTIVE') || res.financial_years[0];
          const activeYear = activeItem?.year || '';
          const activeChanged = Boolean(activeYear && lastActiveFYRef.current && lastActiveFYRef.current !== activeYear);
          lastActiveFYRef.current = activeYear;

          const saved = localStorage.getItem('selected_fy');
          if (
            forceSwitchToActive ||
            activeChanged ||
            !saved ||
            !res.financial_years.some((f) => f.year === saved)
          ) {
            if (activeYear) {
              setSelectedFYState(activeYear);
              localStorage.setItem('selected_fy', activeYear);
            }
          }
        } else {
          setFinancialYears([]);
          setSelectedFYState('');
          localStorage.removeItem('selected_fy');
          lastActiveFYRef.current = '';
        }
      }
    } catch (err) {
      console.warn('Could not fetch financial years from backend:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchFinancialYears();

    const handleActiveFYUpdated = (e) => {
      const updatedYear = e?.detail?.year;
      if (updatedYear) {
        lastActiveFYRef.current = updatedYear;
        setSelectedFYState(updatedYear);
        localStorage.setItem('selected_fy', updatedYear);
      }
      fetchFinancialYears(true);
    };

    window.addEventListener('active-fy-updated', handleActiveFYUpdated);
    return () => {
      window.removeEventListener('active-fy-updated', handleActiveFYUpdated);
    };
  }, []);

  useRealtimeSync(fetchFinancialYears, { interval: 120000 });

  const setSelectedFY = (newFY) => {
    if (!newFY || newFY === selectedFY) return;
    setSelectedFYState(newFY);
    localStorage.setItem('selected_fy', newFY);
  };

  return (
    <FinancialYearContext.Provider
      value={{
        selectedFY,
        setSelectedFY,
        setFinancialYear: setSelectedFY,
        financialYears,
        refreshFinancialYears: fetchFinancialYears,
        isLoading
      }}
    >
      {children}
    </FinancialYearContext.Provider>
  );
};

export const useFinancialYear = () => {
  const context = useContext(FinancialYearContext);
  if (!context) {
    throw new Error('useFinancialYear must be used within a FinancialYearProvider');
  }
  return context;
};

export default FinancialYearContext;
