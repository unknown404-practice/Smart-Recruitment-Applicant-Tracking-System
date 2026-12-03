import { useState, useEffect, useCallback } from 'react';
import { apiClient } from '../services/apiClient';
import { useAuth } from '../context/AuthContext';

export interface InAppNotification {
  id: string;
  eventType: string;
  subject: string;
  contentBody: string;
  status: string;
  isRead: boolean;
  createdAt: string;
  readAt?: string | null;
  metadata?: Record<string, any>;
}

export const useNotifications = () => {
  const { user, dbUser, loading: authLoading } = useAuth();
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);

  const fetchNotifications = useCallback(async () => {
    if (authLoading || !user || !dbUser?.id) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }

    try {
      setLoading(true);
      const res = await apiClient.get('/notifications');
      if (res.data?.success && Array.isArray(res.data.notifications)) {
        setNotifications(res.data.notifications);
        setUnreadCount(res.data.unreadCount || 0);
      }
    } catch {
      // Retain prior notifications on transient polling errors
    } finally {
      setLoading(false);
    }
  }, [authLoading, user, dbUser?.id]);

  useEffect(() => {
    fetchNotifications();
    // Poll every 30 seconds for live updates
    const interval = setInterval(fetchNotifications, 30000);
    return () => clearInterval(interval);
  }, [fetchNotifications]);

  const markAsRead = useCallback(
    async (id: string) => {
      const target = notifications.find((n) => n.id === id);
      if (!target || target.isRead) return;

      const prevNotifications = notifications;
      const prevUnreadCount = unreadCount;

      // Optimistic update
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, isRead: true, readAt: new Date().toISOString() } : n))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));

      try {
        await apiClient.patch(`/notifications/${id}/read`);
      } catch (err) {
        console.warn('[useNotifications] Failed to sync read status, rolling back:', err);
        setNotifications(prevNotifications);
        setUnreadCount(prevUnreadCount);
      }
    },
    [notifications, unreadCount]
  );

  const markAllAsRead = useCallback(async () => {
    const prevNotifications = notifications;
    const prevUnreadCount = unreadCount;

    setNotifications((prev) =>
      prev.map((n) => ({ ...n, isRead: true, readAt: new Date().toISOString() }))
    );
    setUnreadCount(0);

    try {
      await apiClient.post('/notifications/read-all');
    } catch (err) {
      console.warn('[useNotifications] Failed to sync mark-all-read, rolling back:', err);
      setNotifications(prevNotifications);
      setUnreadCount(prevUnreadCount);
    }
  }, [notifications, unreadCount]);

  return {
    notifications,
    unreadCount,
    loading,
    fetchNotifications,
    markAsRead,
    markAllAsRead,
  };
};

export default useNotifications;
