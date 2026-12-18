import { Language, ReleaseStatus } from './types';

export interface Translations {
  brandName: string;
  tagline: string;
  nav: {
    home: string;
    dramas: string;
    movies: string;
    liveChannels: string;
    search: string;
    myList: string;
    profile: string;
    comingSoon: string;
    promos: string;
    osts: string;
    allEpisodes: string;
  };
  actions: {
    watchNow: string;
    play: string;
    resume: string;
    details: string;
    saveForLater: string;
    inMyList: string;
    seeAll: string;
    showAllEpisodes: string;
    back: string;
    signIn: string;
    register: string;
    continueAsGuest: string;
    logout: string;
    clearHistory: string;
    remove: string;
    installApp: string;
    nextEpisode: string;
    previousEpisode: string;
    episodes: string;
    cast: string;
    related: string;
    promosTab: string;
    skipIntro: string;
  };
  sections: {
    featured: string;
    continueWatching: string;
    onAirDramas: string;
    trendingDramas: string;
    ostSection: string;
    popularMovies: string;
    recentlyAdded: string;
    latestEpisodes: string;
    comingSoon: string;
    newTeasers: string;
    upcomingPromos: string;
    recommended: string;
    myListShortcuts: string;
    liveChannels: string;
    watchHistory: string;
    notifications: string;
  };
  labels: {
    comingSoonTitle: string;
    dateNotAnnounced: string;
    streamUnavailable: string;
    sourceNotConfigured: string;
    guestMode: string;
    registeredAccount: string;
    allGenres: string;
    noVerifiedContent: string;
    noVerifiedDesc: string;
    noResults: string;
    searchPlaceholder: string;
    language: string;
    playbackPrefs: string;
    subtitles: string;
    audio: string;
    quality: string;
    speed: string;
    notificationsPrefs: string;
    accountSettings: string;
    resetPassword: string;
    deleteAccount: string;
    savedTab: string;
    watchedTab: string;
    popularSearches: string;
    director: string;
    producer: string;
    ost: string;
    promos: string;
    allChannels: string;
    upcomingDramaPromos: string;
    upcomingEpisodePromos: string;
    allPromos: string;
  };
  statuses: Record<ReleaseStatus, string>;
}

export const TRANSLATIONS: Record<Language, Translations> = {
  en: {
    brandName: 'Dastaan M+',
    tagline: 'Dramas, Movies & Live TV',
    nav: {
      home: 'Home',
      dramas: 'Dramas',
      movies: 'Movies',
      liveChannels: 'Live Channels',
      search: 'Search',
      myList: 'My List',
      profile: 'Profile & Settings',
      comingSoon: 'Coming Soon',
      promos: 'Episode Promos',
      osts: 'OSTs',
      allEpisodes: 'All Episodes',
    },
    actions: {
      watchNow: 'Watch Now',
      play: 'Play',
      resume: 'Resume',
      details: 'Details',
      saveForLater: 'Save for Later',
      inMyList: 'Saved in My List',
      seeAll: 'See All',
      showAllEpisodes: 'Show All Episodes',
      back: 'Back',
      signIn: 'Sign In',
      register: 'Create Account',
      continueAsGuest: 'Continue as Guest',
      logout: 'Sign Out',
      clearHistory: 'Clear History',
      remove: 'Remove',
      installApp: 'Install App',
      nextEpisode: 'Next Episode',
      previousEpisode: 'Previous Episode',
      episodes: 'Episodes',
      cast: 'Cast',
      related: 'Related',
      promosTab: 'Promos',
      skipIntro: 'Skip Intro',
    },
    sections: {
      featured: 'Featured Premiere',
      continueWatching: 'Continue Watching',
      onAirDramas: 'On Air Dramas',
      trendingDramas: 'Trending Dramas',
      ostSection: 'Original Soundtracks (OSTs)',
      popularMovies: 'Popular Movies',
      recentlyAdded: 'Recently Added',
      latestEpisodes: 'Latest Episodes',
      comingSoon: 'Coming Soon & Upcoming',
      newTeasers: 'New Teasers & Promos',
      upcomingPromos: 'Upcoming Episode Promos',
      recommended: 'Recommended For You',
      myListShortcuts: 'From Your List',
      liveChannels: 'Live TV Channels',
      watchHistory: 'Watch History',
      notifications: 'Verified Notifications',
    },
    labels: {
      comingSoonTitle: 'Coming Soon',
      dateNotAnnounced: 'Date Not Announced',
      streamUnavailable: 'Stream Unavailable',
      sourceNotConfigured: 'Video source is not configured for this item yet.',
      guestMode: 'Guest Mode (Saved on this device)',
      registeredAccount: 'Verified Member Account',
      allGenres: 'All Genres',
      noVerifiedContent: 'No Verified Content Published Yet',
      noVerifiedDesc:
        'Dastaan M+ strictly publishes verified dramas, movies, and authorized streams. Approved releases will appear here automatically.',
      noResults: 'No verified titles or channels matched your search.',
      searchPlaceholder: 'Search dramas, movies, OSTs, episodes, or channels...',
      language: 'Interface Language',
      playbackPrefs: 'Playback Preferences',
      subtitles: 'Subtitles',
      audio: 'Audio Language',
      quality: 'Video Quality',
      speed: 'Playback Speed',
      notificationsPrefs: 'Notification Preferences',
      accountSettings: 'Account & Security',
      resetPassword: 'Reset Password',
      deleteAccount: 'Delete Account',
      savedTab: 'Saved',
      watchedTab: 'Watched',
      popularSearches: 'Popular Searches',
      director: 'Director',
      producer: 'Producer',
      ost: 'OST',
      promos: 'Promos',
      allChannels: 'All Channels',
      upcomingDramaPromos: 'Upcoming Drama Promos',
      upcomingEpisodePromos: 'Upcoming Episode Promos',
      allPromos: 'All Promos',
    },
    statuses: {
      on_air: 'ON AIR',
      finished: 'FINISHED',
      upcoming: 'UPCOMING',
      coming_soon: 'Coming Soon',
      releasing_today: 'Releasing Today',
      released: 'Released',
      delayed: 'Delayed',
    },
  },
  ur: {
    brandName: 'داستان ایم پلس',
    tagline: 'ڈرامے، فلمیں اور لائیو ٹی وی چینلز',
    nav: {
      home: 'ہوم',
      dramas: 'ڈرامے',
      movies: 'فلمیں',
      liveChannels: 'لائیو چینلز',
      search: 'تلاش کریں',
      myList: 'میری فہرست',
      profile: 'پروفائل اور سیٹنگز',
      comingSoon: 'جلد آ رہا ہے',
      promos: 'اقساط کے پروموز',
      osts: 'او ایس ٹی',
      allEpisodes: 'تمام اقساط',
    },
    actions: {
      watchNow: 'ابھی دیکھیں',
      play: 'چلائیں',
      resume: 'جاری رکھیں',
      details: 'تفصیلات',
      saveForLater: 'میری فہرست میں شامل کریں',
      inMyList: 'فہرست میں محفوظ ہے',
      seeAll: 'سب دیکھیں',
      showAllEpisodes: 'تمام اقساط دیکھیں',
      back: 'واپس',
      signIn: 'لاگ ان',
      register: 'اکاؤنٹ بنائیں',
      continueAsGuest: 'مہمان کے طور پر جاری رکھیں',
      logout: 'لاگ آؤٹ',
      clearHistory: 'ہسٹری صاف کریں',
      remove: 'ہٹائیں',
      installApp: 'ایپ انسٹال کریں',
      nextEpisode: 'اگلی قسط',
      previousEpisode: 'پچھلی قسط',
      episodes: 'اقساط',
      cast: 'کاسٹ',
      related: 'متعلقہ',
      promosTab: 'پروموز',
      skipIntro: 'انٹرو چھوڑیں',
    },
    sections: {
      featured: 'نمایاں پیشکش',
      continueWatching: 'دیکھنا جاری رکھیں',
      onAirDramas: 'آن ایئر ڈرامے',
      trendingDramas: 'مقبول ڈرامے',
      ostSection: 'اصل ساؤنڈ ٹریکس (OSTs)',
      popularMovies: 'مقبول فلمیں',
      recentlyAdded: 'حال ہی میں شامل',
      latestEpisodes: 'تازہ ترین اقساط',
      comingSoon: 'جلد آ رہا ہے اور آنے والے',
      newTeasers: 'نئے ٹیزرز اور پروموز',
      upcomingPromos: 'آنے والی اقساط کے پروموز',
      recommended: 'آپ کے لیے تجویز کردہ',
      myListShortcuts: 'آپ کی فہرست سے',
      liveChannels: 'لائیو ٹی وی چینلز',
      watchHistory: 'واچ ہسٹری',
      notifications: 'تصدیق شدہ اطلاعات',
    },
    labels: {
      comingSoonTitle: 'جلد آ رہا ہے',
      dateNotAnnounced: 'تاریخ کا اعلان نہیں ہوا',
      streamUnavailable: 'اسٹریم دستیاب نہیں ہے',
      sourceNotConfigured: 'اس ویڈیو کا مجاز لنک ابھی ترتیب نہیں دیا گیا۔',
      guestMode: 'مہمان موڈ (ڈیوائس پر محفوظ)',
      registeredAccount: 'تصدیق شدہ ممبر اکاؤنٹ',
      allGenres: 'تمام اقسام',
      noVerifiedContent: 'ابھی کوئی تصدیق شدہ مواد شائع نہیں ہوا',
      noVerifiedDesc:
        'داستان ایم پلس پر صرف تصدیق شدہ ڈرامے، فلمیں اور مجاز چینلز شائع کیے جاتے ہیں۔ منظور شدہ مواد یہاں ظاہر ہوگا۔',
      noResults: 'آپ کی تلاش کے مطابق کوئی تصدیق شدہ مواد نہیں ملا۔',
      searchPlaceholder: 'ڈرامے، فلمیں، او ایس ٹی، اقساط یا چینلز تلاش کریں...',
      language: 'ایپ کی زبان',
      playbackPrefs: 'پلے بیک کی ترجیحات',
      subtitles: 'سب ٹائٹلز',
      audio: 'آڈیو زبان',
      quality: 'ویڈیو کوالٹی',
      speed: 'اسپیڈ',
      notificationsPrefs: 'اطلاعات کی ترجیحات',
      accountSettings: 'اکاؤنٹ اور سیکیورٹی',
      resetPassword: 'پاس ورڈ تبدیل کریں',
      deleteAccount: 'اکاؤنٹ حذف کریں',
      savedTab: 'پسندیدہ',
      watchedTab: 'دیکھا ہوا',
      popularSearches: 'مقبول تلاشیں',
      director: 'ہدایت کار',
      producer: 'پروڈیوسر',
      ost: 'او ایس ٹی',
      promos: 'پروموز',
      allChannels: 'تمام چینلز',
      upcomingDramaPromos: 'آنے والے ڈراموں کے پروموز',
      upcomingEpisodePromos: 'آنے والی اقساط کے پروموز',
      allPromos: 'تمام پروموز',
    },
    statuses: {
      on_air: 'آن ایئر',
      finished: 'مکمل',
      upcoming: 'آنے والا',
      coming_soon: 'جلد آ رہا ہے',
      releasing_today: 'آج ریلیز',
      released: 'ریلیز شدہ',
      delayed: 'تاخیر کا شکار',
    },
  },
  roman_ur: {
    brandName: 'Dastaan M+',
    tagline: 'Dramas, Movies aur Live TV Channels',
    nav: {
      home: 'Home',
      dramas: 'Dramas',
      movies: 'Movies',
      liveChannels: 'Live Channels',
      search: 'Talash Karein',
      myList: 'Meri List',
      profile: 'Profile aur Settings',
      comingSoon: 'Jald Aa Raha Hai',
      promos: 'Episode Promos',
      osts: 'OSTs',
      allEpisodes: 'Tamam Qistein',
    },
    actions: {
      watchNow: 'Abhi Dekhein',
      play: 'Chalayein',
      resume: 'Jari Rakhein',
      details: 'Tafseelat',
      saveForLater: 'Baad Mein Dekhein',
      inMyList: 'List Mein Save Hai',
      seeAll: 'Sab Dekhein',
      showAllEpisodes: 'Tamam Qistein Dekhein',
      back: 'Wapas',
      signIn: 'Sign In Karein',
      register: 'Naya Account Banayein',
      continueAsGuest: 'Guest Ban Kar Dekhein',
      logout: 'Sign Out',
      clearHistory: 'History Saaf Karein',
      remove: 'Hatayein',
      installApp: 'App Install Karein',
      nextEpisode: 'Agli Qist',
      previousEpisode: 'Pichli Qist',
      episodes: 'Qistein',
      cast: 'Cast',
      related: 'Miltay Jultay',
      promosTab: 'Promos',
      skipIntro: 'Skip Intro',
    },
    sections: {
      featured: 'Khas Peshkash',
      continueWatching: 'Dekhna Jari Rakhein',
      onAirDramas: 'On Air Dramas',
      trendingDramas: 'Trending Dramas',
      ostSection: 'Original Soundtracks (OSTs)',
      popularMovies: 'Mashoor Movies',
      recentlyAdded: 'Haal Hi Mein Shamil',
      latestEpisodes: 'Taza Tareen Qistein',
      comingSoon: 'Jald Aa Raha Hai',
      newTeasers: 'Naye Teasers aur Promos',
      upcomingPromos: 'Agli Qist Ke Promos',
      recommended: 'Aap Ke Liye Khas',
      myListShortcuts: 'Aap Ki List Se',
      liveChannels: 'Live TV Channels',
      watchHistory: 'Watch History',
      notifications: 'Tasdeeq Shuda Khabrein',
    },
    labels: {
      comingSoonTitle: 'Jald Aa Raha Hai',
      dateNotAnnounced: 'Tareekh Ka Elaan Nahi Hua',
      streamUnavailable: 'Stream Dastiyab Nahi',
      sourceNotConfigured: 'Is video ka source abhi set nahi hua.',
      guestMode: 'Guest Mode (Is device par save)',
      registeredAccount: 'Tasdeeq Shuda Account',
      allGenres: 'Tamam Categories',
      noVerifiedContent: 'Abhi Koi Tasdeeq Shuda Mawad Maujood Nahi',
      noVerifiedDesc:
        'Dastaan M+ par sirf tasdeeq shuda dramas, movies aur ijazat yafta streams dikhaye jate hain.',
      noResults: 'Aap ki talash se milta julta koi mawad nahi mila.',
      searchPlaceholder: 'Drama, movie, OST, qist ya channel talash karein...',
      language: 'App Ki Zaban',
      playbackPrefs: 'Playback Settings',
      subtitles: 'Subtitles',
      audio: 'Audio Zaban',
      quality: 'Video Quality',
      speed: 'Speed',
      notificationsPrefs: 'Notifications Settings',
      accountSettings: 'Account aur Security',
      resetPassword: 'Password Reset Karein',
      deleteAccount: 'Account Khatam Karein',
      savedTab: 'Mehfooz',
      watchedTab: 'Dekha Hua',
      popularSearches: 'Mashoor Talash',
      director: 'Director',
      producer: 'Producer',
      ost: 'OST',
      promos: 'Promos',
      allChannels: 'Tamam Channels',
      upcomingDramaPromos: 'Upcoming Drama Promos',
      upcomingEpisodePromos: 'Upcoming Episode Promos',
      allPromos: 'Tamam Promos',
    },
    statuses: {
      on_air: 'On Air',
      finished: 'Mukammal',
      upcoming: 'Aanay Wala',
      coming_soon: 'Jald Aa Raha Hai',
      releasing_today: 'Aaj Release',
      released: 'Released',
      delayed: 'Takheer Shuda',
    },
  },
};
