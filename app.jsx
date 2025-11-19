import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, collection, onSnapshot, query, addDoc, deleteDoc, doc, Timestamp } from 'firebase/firestore';

// --- Глобальные переменные Firestore, предоставленные Canvas ---
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : {};
const initialAuthToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : undefined;

// --- Цветовая Палитра (Минимализм - IKB) ---
const colors = {
  // Насыщенный синий Ива Кляйна (IKB)
  kleinBlue: '#002FA7', // Этот HEX-код часто ассоциируется с IKB

  // Дополнительные цвета
  background: '#F0F4F8', // Очень светлый сине-серый фон
  cardBackground: '#FFFFFF', // Белый фон для карточек
  textPrimary: '#1F2937', // Темно-серый для основного текста
  textSecondary: '#6B7280', // Более светлый серый для дополнительного текста
  buttonText: '#FFFFFF', // Белый текст для кнопок
  deleteRed: '#EF4444', // Красный для кнопки удаления
  successGreen: '#10B981', // Зеленый для месячной стоимости
  borderColor: '#D1D5DB', // Светло-серый для границ
  errorBg: '#FEE2E2', // Светло-красный для ошибок
  errorText: '#991B1B', // Темно-красный для текста ошибок
};

// --- Вспомогательные функции ---

/**
 * Рассчитывает общую месячную стоимость подписки.
 * @param {number} cost Стоимость подписки.
 * @param {string} cycle Частота оплаты ('monthly', 'annually', 'weekly').
 * @returns {number} Месячная стоимость.
 */
const calculateMonthlyCost = (cost, cycle) => {
  if (cycle === 'monthly') return cost;
  if (cycle === 'annually') return cost / 12;
  if (cycle === 'weekly') return cost * (365.25 / 12 / 7); // Приблизительно 4.33 недели в месяц
  return 0;
};

// --- Компонент Карточки Подписки ---
const SubscriptionCard = ({ sub, onDelete }) => {
  const monthlyCost = calculateMonthlyCost(sub.cost, sub.cycle);
  const cycleText = sub.cycle === 'monthly' ? 'Ежемесячно' : sub.cycle === 'annually' ? 'Ежегодно' : 'Еженедельно';
  const nextDue = sub.nextDue instanceof Timestamp ? sub.nextDue.toDate().toLocaleDateString('ru-RU') : 'Неизвестно';

  return (
    <div 
      className={`relative flex items-center p-5 rounded-lg shadow-sm border border-gray-200 ${colors.cardBackground}`} 
      style={{ boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.1), 0 1px 2px 0 rgba(0, 0, 0, 0.06)' }} // Минималистичная тень
    >
      <div className={`absolute left-0 top-0 bottom-0 w-1 rounded-l-lg`} style={{ backgroundColor: colors.kleinBlue }}></div>
      
      <div className="flex-1 ml-3"> {/* Отступ от синей полосы */}
        <div className="flex justify-between items-start mb-2">
          <div>
            <h3 className={`text-lg font-semibold ${colors.textPrimary}`}>{sub.name}</h3>
            <p className={`text-xs ${colors.textSecondary}`}>
              {cycleText} &bull; След. платеж: <span className="font-medium">{nextDue}</span>
            </p>
          </div>
          <button
            onClick={() => onDelete(sub.id)}
            className={`text-gray-400 hover:text-${colors.deleteRed} transition-colors p-1 rounded`}
            aria-label={`Удалить подписку ${sub.name}`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm4 0a1 1 0 112 0v6a1 1 0 11-2 0V8z" clipRule="evenodd" />
            </svg>
          </button>
        </div>
        
        <div className="flex justify-between items-center pt-2 border-t border-gray-100">
          <div>
            <p className={`text-xs ${colors.textSecondary}`}>Сумма платежа</p>
            <span className={`text-2xl font-bold ${colors.kleinBlue}`}>
              ${sub.cost.toFixed(2)}
            </span>
          </div>
          <div className="text-right">
            <p className={`text-xs ${colors.textSecondary}`}>Месячный эквивалент</p>
            <span className={`text-xl font-bold`} style={{ color: colors.successGreen }}>
              ${monthlyCost.toFixed(2)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

// --- Компонент Формы Добавления Подписки ---
const SubscriptionForm = ({ db, userId }) => {
  const [name, setName] = useState('');
  const [cost, setCost] = useState('');
  const [cycle, setCycle] = useState('monthly');
  const [nextDue, setNextDue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!db || !userId) {
      setError('Ошибка аутентификации. Пожалуйста, подождите.');
      return;
    }

    const parsedCost = parseFloat(cost);
    if (!name.trim() || isNaN(parsedCost) || parsedCost <= 0 || !nextDue) {
      setError('Пожалуйста, заполните все поля корректными данными.');
      return;
    }

    setIsLoading(true);

    try {
      const nextDueDate = new Date(nextDue);
      const subData = {
        name: name.trim(),
        cost: parsedCost,
        cycle,
        nextDue: Timestamp.fromDate(nextDueDate),
        createdAt: Timestamp.now(),
      };

      const path = `/artifacts/${appId}/users/${userId}/subscriptions`;
      await addDoc(collection(db, path), subData);

      // Сброс формы
      setName('');
      setCost('');
      setCycle('monthly');
      setNextDue('');
    } catch (e) {
      console.error('Ошибка при добавлении документа: ', e);
      setError('Не удалось добавить подписку. Попробуйте снова.');
    } finally {
      setIsLoading(false);
    }
  };

  const today = new Date().toISOString().split('T')[0];

  return (
    <form onSubmit={handleSubmit} className={`p-6 rounded-lg shadow-md border border-gray-200 ${colors.cardBackground}`}>
      <h2 className={`text-2xl font-semibold mb-5 text-center`} style={{ color: colors.kleinBlue }}>Добавить новую подписку</h2>
      {error && (
        <p className={`mb-4 p-3 rounded text-sm`} style={{ backgroundColor: colors.errorBg, color: colors.errorText, border: `1px solid ${colors.deleteRed}` }}>
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Имя */}
        <InputField id="name" label="Название сервиса" value={name} onChange={setName} type="text" placeholder="Например, Netflix" required />

        {/* Стоимость */}
        <InputField id="cost" label="Стоимость ($)" value={cost} onChange={setCost} type="number" step="0.01" placeholder="9.99" required />

        {/* Частота */}
        <div className="col-span-1">
          <label htmlFor="cycle" className={`block text-sm font-medium mb-1 ${colors.textPrimary}`}>
            Частота оплаты
          </label>
          <select
            id="cycle"
            value={cycle}
            onChange={(e) => setCycle(e.target.value)}
            className={`w-full p-2 border ${colors.borderColor} rounded-md focus:ring-1 focus:ring-${colors.kleinBlue} focus:border-${colors.kleinBlue} transition-colors bg-white text-${colors.textPrimary}`}
          >
            <option value="monthly">Ежемесячно</option>
            <option value="annually">Ежегодно</option>
            <option value="weekly">Еженедельно</option>
          </select>
        </div>

        {/* Дата следующего платежа */}
        <InputField id="nextDue" label="Дата след. платежа" value={nextDue} onChange={setNextDue} type="date" min={today} required />
      </div>

      <button
        type="submit"
        disabled={isLoading}
        className={`w-full mt-6 py-2.5 px-4 rounded-md font-semibold text-base shadow-sm transition duration-300 disabled:opacity-50 flex justify-center items-center`}
        style={{ backgroundColor: colors.kleinBlue, color: colors.buttonText }}
      >
        {isLoading ? (
          <svg className="animate-spin -ml-1 mr-3 h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
        ) : (
          'Добавить подписку'
        )}
      </button>
    </form>
  );
};

// Вспомогательный компонент для инпута
const InputField = ({ id, label, value, onChange, type, ...rest }) => (
  <div>
    <label htmlFor={id} className={`block text-sm font-medium mb-1 ${colors.textPrimary}`}>
      {label}
    </label>
    <input
      id={id}
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full p-2 border ${colors.borderColor} rounded-md focus:ring-1 focus:ring-${colors.kleinBlue} focus:border-${colors.kleinBlue} transition-colors bg-white text-${colors.textPrimary}`}
      {...rest}
    />
  </div>
);


// --- Главный Компонент Приложения ---
const App = () => {
  const [subscriptions, setSubscriptions] = useState([]);
  const [db, setDb] = useState(null);
  const [auth, setAuth] = useState(null);
  const [userId, setUserId] = useState(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [loadingError, setLoadingError] = useState(null);

  // 1. Инициализация Firebase и Аутентификация
  useEffect(() => {
    try {
      if (!Object.keys(firebaseConfig).length) {
        setLoadingError("Ошибка: Конфигурация Firebase не загружена.");
        return;
      }
      const app = initializeApp(firebaseConfig);
      const firestore = getFirestore(app);
      const authInstance = getAuth(app);
      
      setDb(firestore);
      setAuth(authInstance);

      // Прослушиватель состояния аутентификации
      const unsubscribe = onAuthStateChanged(authInstance, async (user) => {
        if (!user) {
          try {
            if (initialAuthToken) {
              await signInWithCustomToken(authInstance, initialAuthToken);
            } else {
              await signInAnonymously(authInstance);
            }
          } catch (error) {
            console.error('Ошибка анонимной/пользовательской авторизации:', error);
            setLoadingError('Не удалось войти в систему. Функционал базы данных недоступен.');
          }
        }
        
        setUserId(authInstance.currentUser?.uid || crypto.randomUUID());
        setIsAuthReady(true);
      });

      return () => unsubscribe(); // Очистка прослушивателя
    } catch (e) {
      console.error("Ошибка инициализации Firebase:", e);
      setLoadingError(`Ошибка инициализации приложения: ${e.message}`);
    }
  }, []);

  // 2. Загрузка данных подписок в реальном времени (onSnapshot)
  useEffect(() => {
    if (!db || !userId || !isAuthReady) return;

    const path = `/artifacts/${appId}/users/${userId}/subscriptions`;
    const subscriptionsRef = collection(db, path);
    const q = query(subscriptionsRef);

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const subsData = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data(),
        cost: doc.data().cost || 0,
        cycle: doc.data().cycle || 'monthly',
      }));
      setSubscriptions(subsData);
    }, (error) => {
      console.error("Ошибка прослушивания подписок:", error);
      setLoadingError(`Ошибка загрузки данных: ${error.message}`);
    });

    return () => unsubscribe();
  }, [db, userId, isAuthReady]);

  const handleDeleteSubscription = useCallback(async (id) => {
    if (!db || !userId) return;
    
    const confirmed = window.confirm('Вы уверены, что хотите удалить эту подписку?');

    if (confirmed) {
        try {
            const docRef = doc(db, `/artifacts/${appId}/users/${userId}/subscriptions`, id);
            await deleteDoc(docRef);
        } catch (error) {
            console.error('Ошибка при удалении подписки:', error);
        }
    }
  }, [db, userId]);

  // Расчет общей месячной стоимости
  const totalMonthlyCost = useMemo(() => {
    return subscriptions.reduce((total, sub) => {
      const cost = sub.cost || 0;
      return total + calculateMonthlyCost(cost, sub.cycle);
    }, 0);
  }, [subscriptions]);

  const totalSubscriptions = subscriptions.length;

  return (
    <div className={`min-h-screen p-4 sm:p-8 font-sans`} style={{ backgroundColor: colors.background }}>
      <div className="max-w-4xl mx-auto">
        {/* Шапка и Итоги */}
        <header className={`mb-8 p-6 rounded-lg shadow-md border border-gray-200 ${colors.cardBackground}`}>
          <h1 className={`text-3xl font-bold mb-2`} style={{ color: colors.kleinBlue }}>
            Трекер Подписок
          </h1>
          <p className={`text-sm ${colors.textSecondary} mb-5`}>
            Ваш ID пользователя: <span className="font-mono text-xs p-1 bg-gray-100 rounded">{userId || 'Загрузка...'}</span>
          </p>

          {loadingError && (
             <div className={`p-3 mb-4 text-sm rounded`} style={{ backgroundColor: colors.errorBg, color: colors.errorText, border: `1px solid ${colors.deleteRed}` }} role="alert">
                <span className="font-medium">Ошибка данных:</span> {loadingError}
             </div>
          )}

          {/* Карточки Итогов */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className={`p-5 rounded-lg text-white shadow-sm`} style={{ backgroundColor: colors.kleinBlue }}>
              <p className="text-sm opacity-90">Общая ежемесячная стоимость</p>
              <p className="text-3xl font-bold mt-1">
                ${totalMonthlyCost.toFixed(2)}
              </p>
            </div>
            <div className={`p-5 rounded-lg text-white shadow-sm`} style={{ backgroundColor: colors.kleinBlue }}>
              <p className="text-sm opacity-90">Всего подписок</p>
              <p className="text-3xl font-bold mt-1">
                {totalSubscriptions}
              </p>
            </div>
          </div>
        </header>

        {/* Форма добавления */}
        <section className="mb-12">
          <SubscriptionForm db={db} userId={userId} />
        </section>

        {/* Список подписок */}
        <section>
          <h2 className={`text-2xl font-semibold mb-5`} style={{ color: colors.kleinBlue }}>
            Ваши Подписки ({totalSubscriptions})
          </h2>
          {subscriptions.length === 0 ? (
            <div className={`p-8 text-center border border-dashed rounded-lg ${colors.borderColor} ${colors.cardBackground} ${colors.textSecondary}`}>
              <p className="text-base font-medium">Нет активных подписок.</p>
              <p className="mt-2 text-sm">Добавьте свою первую подписку, используя форму выше.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {subscriptions.map(sub => (
                <SubscriptionCard key={sub.id} sub={sub} onDelete={handleDeleteSubscription} />
              ))}
            </div>
          )}
        </section>

        <div id="custom-modal-root"></div>
        
      </div>
    </div>
  );
};

export default App;
