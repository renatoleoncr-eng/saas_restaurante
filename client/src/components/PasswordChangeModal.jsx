import React, { useState } from 'react';
import axios from 'axios';
import { Lock, Save } from 'lucide-react';
import { useRestaurant } from '../contexts/RestaurantContext';
import ModalShell from './ui/ModalShell';
import Button from './ui/Button';
import CharCount from './common/CharCount';

export default function PasswordChangeModal({ targetUser, onClose }) {
    const { user } = useRestaurant();
    
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [newPin, setNewPin] = useState(targetUser.pin || '');
    const [error, setError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const isSelf = user?.id === targetUser?.id;
    const isAdmin = user?.role === 'admin';

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (submitting) return;
        setError('');

        if (newPassword || confirmPassword) {
            if (newPassword !== confirmPassword) {
                setError('Las nuevas contraseñas no coinciden');
                return;
            }
        }

        if (!newPassword && newPin === (targetUser.pin || '')) {
            setError('Debe ingresar una nueva contraseña o un nuevo PIN para guardar cambios');
            return;
        }

        setSubmitting(true);

        try {
            await axios.put(`/api/users/${targetUser.id}/password`, {
                currentPassword, // Backend will ignore if admin
                newPassword: newPassword || undefined,
                newPin: newPin || null,
                requesterRole: user?.role,
                requesterId: user?.id,
                userId: user?.id
            });
            alert('Credenciales actualizadas correctamente');
            onClose();
        } catch (err) {
            setError(err.response?.data?.error || 'Error al guardar cambios');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <ModalShell
            isOpen={true}
            onClose={onClose}
            title={`Cambiar Contraseña: ${targetUser?.username || ''}`}
            icon={<Lock size={18} />}
            headerVariant="brand"
            size="sm"
        >
            <form onSubmit={handleSubmit} className="space-y-4">
                <input
                    type="text"
                    autoComplete="username"
                    value={targetUser?.username || ''}
                    readOnly
                    hidden
                    aria-hidden="true"
                    tabIndex={-1}
                />
                {error && (
                    <div className="bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/50 p-3 rounded text-sm border border-red-200">
                        {error}
                    </div>
                )}

                {/* Only ask current password if it's the user changing their own and not admin overriding */}
                {isSelf && (
                    <div>
                        <div className="flex justify-between items-center mb-1">
                            <label className="block text-sm font-medium text-gray-700 dark:text-slate-300">
                                Contraseña Actual
                            </label>
                            <CharCount value={currentPassword} max={100} />
                        </div>
                        <input
                            type="password"
                            maxLength={100}
                            autoComplete="current-password"
                            className="w-full border dark:border-slate-700 rounded p-2 text-sm bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500"
                            value={currentPassword}
                            onChange={e => setCurrentPassword(e.target.value)}
                            required={!isAdmin}
                            disabled={submitting}
                        />
                    </div>
                )}

                <div>
                    <div className="flex justify-between items-center mb-1">
                        <label className="block text-sm font-medium text-gray-700 dark:text-slate-300">
                            Nueva Contraseña (Dejar en blanco si no desea cambiarla)
                        </label>
                        <CharCount value={newPassword} max={100} />
                    </div>
                    <input
                        type="password"
                        maxLength={100}
                        autoComplete="new-password"
                        className="w-full border dark:border-slate-700 rounded p-2 text-sm bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500"
                        value={newPassword}
                        onChange={e => setNewPassword(e.target.value)}
                        disabled={submitting}
                    />
                </div>

                <div>
                    <div className="flex justify-between items-center mb-1">
                        <label className="block text-sm font-medium text-gray-700 dark:text-slate-300">
                            Confirmar Nueva Contraseña
                        </label>
                        <CharCount value={confirmPassword} max={100} />
                    </div>
                    <input
                        type="password"
                        maxLength={100}
                        autoComplete="new-password"
                        className="w-full border dark:border-slate-700 rounded p-2 text-sm bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500"
                        value={confirmPassword}
                        onChange={e => setConfirmPassword(e.target.value)}
                        disabled={submitting}
                    />
                </div>

                <div>
                    <div className="flex justify-between items-center mb-1">
                        <label className="block text-sm font-medium text-gray-700 dark:text-slate-300">
                            PIN de Mozo (4 dígitos, opcional)
                        </label>
                        <CharCount value={newPin} max={4} />
                    </div>
                    <input
                        type="text"
                        maxLength={4}
                        pattern="\d*"
                        placeholder="Ej: 1234"
                        className="w-full border dark:border-slate-700 rounded p-2 text-sm bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500"
                        value={newPin}
                        onChange={e => {
                            const val = e.target.value.replace(/\D/g, ''); // only digits
                            setNewPin(val);
                        }}
                        disabled={submitting}
                    />
                </div>

                <div className="pt-4 flex justify-end gap-2 text-sm font-medium">
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={onClose}
                        disabled={submitting}
                    >
                        Cancelar
                    </Button>
                    <Button
                        type="submit"
                        variant="primary"
                        loading={submitting}
                        icon={<Save size={16} />}
                    >
                        Guardar
                    </Button>
                </div>
            </form>
        </ModalShell>
    );
}
